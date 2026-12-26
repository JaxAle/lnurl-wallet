// Das Werkzeug des NWC-Dienstes in der Wallet: dieselben Wege wie „Bezahlen“ (Bezahlen.tsx), nur ohne
// Bildschirm — Schein wählen (ohne Stellen, deren eigener Knoten die Rechnung stellt), abspalten,
// einschmelzen, als 'zahlung' sperren, auf den Nachweis (LUD-21 verify) mit Preimage warten.
// Was in der Wartezeit nicht entschieden ist, führt die Bezahl-Wache wie jede Zahlung zu Ende.
import {
  decodeBolt11AmountMsat,
  decodeBolt11Payee,
  fetchInvoiceVerification,
  meltNote,
  NoteSpentError,
  NoteUnknownError,
  PendingNoteError,
  requireNoteK1,
  sameInvoice,
  serverOf,
  ServiceError
} from '../lnurlcash'
import type {Bearer} from '../storage'
import {trustedMints} from '../trustedMints'
import {scheinUeber, scheineJeStelle, teilbar} from '../roehren/abspalten'
import {bezahlt, pruefeZahlung} from '../roehren/bezahlwache'
import {teilGebuehrMsat} from '../roehren/gebuehren'
import {erreichbar, gebunden} from '../roehren/klaerung'
import type {Absage, Ergebnis, Vorbereitet, Werkzeug} from './dienst'
import type {Verbindung} from './verbindungen'

export type ZahlCtx = Parameters<typeof scheinUeber>[2] & {
  updateBearer: (id: string, c: Partial<Omit<Bearer, 'id'>>) => Promise<void>
  removeBearer: (id: string) => void | Promise<void>
  logActivity: (kind: any, text: string, label?: string) => void
}

// die Stelle hat geantwortet und den Schein abgelehnt — nichts ist geflossen
const abgelehnt = (err: unknown) =>
  err instanceof NoteUnknownError ||
  err instanceof NoteSpentError ||
  err instanceof PendingNoteError ||
  err instanceof ServiceError

const WARTEN_MS = 45_000
const TAKT_MS = 2_000
const sats = (msat: number) => Math.floor(msat / 1000).toLocaleString('de-DE')

export const verfuegbar = (bearers: Bearer[]): Bearer[] => {
  const g = gebunden()
  return bearers.filter(
    b => !b.spent && !b.deviceId && b.verified && !g.has(b.id)
  )
}

// Kandidaten der Reihe nach (je Stelle einer, ohne die eigene Stelle des Empfängers); ist eine nicht
// erreichbar, kommt die nächste dran — bevor irgendeine Stelle gefragt wurde, ist das eine Ablehnung
type Plan = Vorbereitet & {kandidaten: Bearer[]; rechnung: string}

export const vorbereite = (
  bearers: Bearer[],
  rechnung: string,
  betragMsat?: number
): Plan | Absage => {
  const msat = decodeBolt11AmountMsat(rechnung)
  if (!msat)
    return {
      code: 'NOT_IMPLEMENTED',
      text: 'Rechnungen ohne Betrag kann diese Wallet nicht bezahlen'
    }
  if (betragMsat !== undefined && betragMsat !== msat)
    return {code: 'OTHER', text: 'Betrag passt nicht zur Rechnung'}
  const empfaenger = decodeBolt11Payee(rechnung)
  const selbst = new Set(
    trustedMints()
      .filter(m => empfaenger && m.nodePubkey?.toLowerCase() === empfaenger)
      .map(m => serverOf(m.server))
  )
  const da = verfuegbar(bearers)
  const jeStelle = scheineJeStelle(da, msat)
  // erst der beste Schein je Stelle, dann die übrigen passenden (lehnt eine Stelle einen ab)
  const alle = [
    ...jeStelle,
    ...da
      .filter(b => teilbar(b, msat) && !jeStelle.includes(b))
      .sort((a, b) => a.amount - b.amount)
  ]
  const kandidaten = alle.filter(b => !selbst.has(serverOf(b.url)))
  if (!kandidaten.length)
    return alle.length
      ? {
          code: 'OTHER',
          text: `Rechnung gehört zum Knoten von ${[...selbst].join(', ')}`
        }
      : {code: 'INSUFFICIENT_BALANCE', text: 'Kein Schein deckt den Betrag'}
  // muss geteilt werden: zuletzt gemessene Teilgebühr, mindestens 1 Sat (Profil: Limit inkl. Gebühr);
  // für das Limit zählt der teuerste Kandidat
  const gebuehrMsat = Math.max(
    ...kandidaten.map(b =>
      b.amount === msat ? 0 : Math.max(teilGebuehrMsat(serverOf(b.url)), 1000)
    )
  )
  return {msat, gebuehrMsat, kandidaten, rechnung}
}

export const zahle = async (
  plan: Plan,
  verbindung: Verbindung,
  ctx: ZahlCtx,
  warten = WARTEN_MS
): Promise<Ergebnis> => {
  // der Reihe nach: nicht erreichbar, oder die Stelle lehnt den Schein ab (unbekannt, ausgegeben,
  // schwebt — beim Teilen oder beim Einschmelzen) → nächster Kandidat. Bis eine Stelle das Einschmelzen
  // annimmt, fließt nichts an den Empfänger. Höchstens drei Versuche: jedes Teilen kostet Gebühr, und
  // lehnt die Stelle die Rechnung selbst ab, hilft kein weiterer Schein.
  let grund = 'Keine der Ausgabestellen ist gerade erreichbar'
  let versuche = 0
  for (const b of plan.kandidaten) {
    if (versuche >= 3) break
    if (!(await erreichbar(serverOf(b.url)))) continue
    let schein: Bearer | null
    try {
      schein = await scheinUeber(b, plan.msat, ctx)
    } catch (err) {
      if (!abgelehnt(err))
        return {ok: false, klar: false, text: (err as Error).message}
      grund = (err as Error).message
      continue
    }
    if (!schein) return {ok: false, klar: false, text: 'Teilen blieb unklar'}
    // gezählt wird erst, was Gebühr kosten kann (abgelehnte Teilungen kosten nichts)
    versuche++
    const gebuehrMsat =
      b.amount === plan.msat ? 0 : teilGebuehrMsat(serverOf(b.url))
    let verify: string | undefined
    try {
      verify = (
        await meltNote(
          schein.callback,
          requireNoteK1(schein.url),
          plan.rechnung
        )
      ).verify
    } catch (err) {
      if (err instanceof NoteSpentError)
        await ctx.updateBearer(schein.id, {spent: true})
      // keine Antwort der Stelle: angestoßen oder nicht, man weiß es nicht
      if (!abgelehnt(err))
        return {ok: false, klar: false, text: (err as Error).message}
      grund = (err as Error).message
      continue
    }
    // angenommen: ab hier gibt es keinen zweiten Versuch mehr
    return warteAufNachweis(
      schein,
      verify,
      gebuehrMsat,
      plan,
      verbindung,
      ctx,
      warten
    )
  }
  return {ok: false, klar: true, text: grund}
}

const warteAufNachweis = async (
  schein: Bearer,
  verify: string | undefined,
  gebuehrMsat: number,
  plan: Plan,
  verbindung: Verbindung,
  ctx: ZahlCtx,
  warten: number
): Promise<Ergebnis> => {
  const ergebnis = {verify}
  const zahlung = {
    seit: Date.now(),
    text: `${sats(plan.msat)} Sats bezahlt per NWC (${verbindung.name})`,
    verify: ergebnis.verify,
    pr: plan.rechnung
  }
  await ctx.updateBearer(schein.id, {
    spent: true,
    spentGrund: 'zahlung',
    zahlung
  })
  const gesperrt: Bearer = {
    ...schein,
    spent: true,
    spentGrund: 'zahlung',
    zahlung
  }
  if (!ergebnis.verify)
    return {ok: false, klar: false, text: 'Stelle gibt keinen Nachweis'}

  const ende = Date.now() + warten
  while (Date.now() < ende) {
    try {
      const v = await fetchInvoiceVerification(ergebnis.verify)
      if (v.settled && sameInvoice(v.pr, plan.rechnung)) {
        await bezahlt(gesperrt, ctx)
        return v.preimage
          ? {ok: true, preimage: v.preimage.toLowerCase(), gebuehrMsat}
          : {
              ok: false,
              klar: false,
              text: 'Bezahlt, aber die Stelle nennt kein Preimage'
            }
      }
    } catch {
      // Nachweis gerade nicht erreichbar — der Schein selbst sagt es auch
    }
    const e = await pruefeZahlung(gesperrt, ctx)
    if (e === 'gescheitert')
      return {
        ok: false,
        klar: true,
        text: 'Die Zahlung ist nicht durchgegangen'
      }
    await new Promise(r => setTimeout(r, TAKT_MS))
  }
  return {ok: false, klar: false, text: 'Noch keine Bestätigung der Stelle'}
}

export const werkzeug = (
  bearers: () => Bearer[],
  ctx: ZahlCtx,
  speichere: (v: Verbindung) => void
): Werkzeug => ({
  guthabenMsat: () => verfuegbar(bearers()).reduce((a, b) => a + b.amount, 0),
  vorbereite: (r, betrag) => vorbereite(bearers(), r, betrag),
  zahle: (p, v) => zahle(p as Plan, v, ctx),
  speichere
})
