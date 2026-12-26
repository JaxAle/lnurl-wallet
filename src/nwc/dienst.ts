// Der NWC-Dienst selbst (NIP-47) — rein: Anfrage + Verbindung + Werkzeug → Antwort + neuer Stand.
// Folgt dem Profil für Schein-Wallets (lnurlcash-conformance docs/NWC-PROFILE.md, 2026-08):
// - zu alte Anfragen werden nicht beantwortet (eine nachgereichte pay_invoice wäre eine zweite Zahlung)
// - schon beantwortete Kennung → dieselbe Antwort, nicht doppelt zahlen
// - Limit inklusive erwarteter Gebühr prüfen; vor dem Versuch abbuchen, bei Ablehnung/klarem Scheitern
//   zurück, bei unklarem Ausgang abgebucht lassen
// - Erfolg nur mit echtem Preimage (64 hex), sonst OTHER „möglicherweise unterwegs“
// Die Wache (NwcWache.tsx) reiht pay_invoice je Verbindung hintereinander.
import type {Antwort, Methode, Verbindung} from './verbindungen'
import {imMonat, METHODEN} from './verbindungen'

export const MAX_ALTER_S = 120
const MERKEN_MS = 24 * 60 * 60 * 1000

export type Vorbereitet = {
  msat: number
  gebuehrMsat: number
  [k: string]: unknown
}
export type Absage = {
  code: 'INSUFFICIENT_BALANCE' | 'NOT_IMPLEMENTED' | 'OTHER'
  text: string
}
export type Ergebnis =
  | {ok: true; preimage: string; gebuehrMsat: number}
  | {ok: false; klar: boolean; text: string}

export type Werkzeug = {
  guthabenMsat: () => number
  vorbereite: (rechnung: string, betragMsat?: number) => Vorbereitet | Absage
  zahle: (v: Vorbereitet, verbindung: Verbindung) => Promise<Ergebnis>
  speichere: (v: Verbindung) => void
}

const fehler = (typ: string, code: string, message: string): Antwort => ({
  result_type: typ,
  error: {code, message}
})

const istAbsage = (x: Vorbereitet | Absage): x is Absage => 'code' in x

export const bearbeite = async (
  anfrage: {id: string; created_at: number; inhalt: string},
  verbindung: Verbindung,
  w: Werkzeug,
  jetzt = Date.now()
): Promise<{antwort: Antwort; verbindung: Verbindung} | null> => {
  if (jetzt / 1000 - anfrage.created_at > MAX_ALTER_S) return null
  const schon = verbindung.beantwortet[anfrage.id]
  if (schon) return {antwort: schon.antwort, verbindung}

  // die App hat den Link offenbar — ab jetzt braucht ihn die Wallet nicht mehr
  let v: Verbindung = {...imMonat(verbindung, jetzt), link: undefined}
  const merke = (antwort: Antwort) => {
    const beantwortet = Object.fromEntries(
      Object.entries(v.beantwortet).filter(
        ([, b]) => jetzt - b.zeit < MERKEN_MS
      )
    )
    v = {
      ...v,
      zuletzt: jetzt,
      beantwortet: {...beantwortet, [anfrage.id]: {zeit: jetzt, antwort}}
    }
    w.speichere(v)
    return {antwort, verbindung: v}
  }

  let methode = ''
  let params: Record<string, unknown> = {}
  try {
    const j = JSON.parse(anfrage.inhalt)
    methode = String(j.method ?? '')
    params = j.params && typeof j.params === 'object' ? j.params : {}
  } catch {
    return merke(fehler('', 'OTHER', 'Anfrage nicht lesbar'))
  }
  if (verbindung.widerrufen)
    return merke(fehler(methode, 'UNAUTHORIZED', 'Verbindung widerrufen'))
  if (!METHODEN.includes(methode as Methode))
    return merke(
      fehler(methode, 'NOT_IMPLEMENTED', `${methode} kann diese Wallet nicht`)
    )

  if (methode === 'get_info')
    return merke({
      result_type: methode,
      result: {
        alias: 'Beara',
        color: '#f7931a',
        network: 'mainnet',
        methods: [...METHODEN],
        notifications: []
      }
    })
  if (methode === 'get_balance')
    return merke({result_type: methode, result: {balance: w.guthabenMsat()}})

  // pay_invoice
  const rechnung =
    typeof params.invoice === 'string' ? params.invoice.trim() : ''
  if (!rechnung) return merke(fehler(methode, 'OTHER', 'Keine Rechnung'))
  const betrag = typeof params.amount === 'number' ? params.amount : undefined
  const p = w.vorbereite(rechnung, betrag)
  if (istAbsage(p)) return merke(fehler(methode, p.code, p.text))
  if (p.msat > v.limitZahlungSats * 1000)
    return merke(
      fehler(
        methode,
        'QUOTA_EXCEEDED',
        `Mehr als ${v.limitZahlungSats} Sats je Zahlung`
      )
    )
  const kosten = p.msat + p.gebuehrMsat
  if (v.ausgegebenMsat + kosten > v.limitMonatSats * 1000)
    return merke(
      fehler(
        methode,
        'QUOTA_EXCEEDED',
        `Monatslimit ${v.limitMonatSats} Sats erreicht`
      )
    )

  // abbuchen und speichern, bevor die Stelle gefragt wird — samt vorläufiger Antwort: wird Beara mitten in
  // der Zahlung neu geladen, zahlt dieselbe Anfrage danach nicht noch einmal
  v = {
    ...v,
    ausgegebenMsat: v.ausgegebenMsat + kosten,
    beantwortet: {
      ...v.beantwortet,
      [anfrage.id]: {
        zeit: jetzt,
        antwort: fehler(
          methode,
          'OTHER',
          'Unterbrochen — die Zahlung kann noch unterwegs sein'
        )
      }
    }
  }
  w.speichere(v)
  let e: Ergebnis
  try {
    e = await w.zahle(p, v)
  } catch (err) {
    e = {ok: false, klar: false, text: (err as Error).message}
  }
  if (e.ok) {
    if (/^[0-9a-f]{64}$/.test(e.preimage)) {
      // tatsächliche Gebühr statt geschätzter
      v = {
        ...v,
        ausgegebenMsat: v.ausgegebenMsat - p.gebuehrMsat + e.gebuehrMsat
      }
      return merke({
        result_type: methode,
        result: {preimage: e.preimage, fees_paid: e.gebuehrMsat}
      })
    }
    return merke(
      fehler(methode, 'OTHER', 'Bezahlt, aber ohne Nachweis der Stelle')
    )
  }
  // ohne strictNullChecks engt TS die Vereinigung nicht ein
  const f = e as Extract<Ergebnis, {ok: false}>
  if (f.klar) {
    v = {...v, ausgegebenMsat: Math.max(0, v.ausgegebenMsat - kosten)}
    return merke(fehler(methode, 'PAYMENT_FAILED', f.text))
  }
  return merke(
    fehler(methode, 'OTHER', `${f.text} — die Zahlung kann noch unterwegs sein`)
  )
}
