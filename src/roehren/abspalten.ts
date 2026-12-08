// Einen Schein über genau einen Betrag beschaffen — aus Senden herausgezogen (2026-10-17), damit die
// Geschenkkarte denselben, am Pixel belegten Weg geht: passender Schein, sonst vom kleinsten
// größeren abspalten; vorher prüfen, ob die Stelle erreichbar ist (Firmen-WLAN, 2026-10-13), und ein
// unklares Teilen als Vorgang festhalten (klaerung.ts).
import {serverOf} from '../lnurlcash'
import {splitBearerIntoAmounts} from '../noteSplitting'
import type {Bearer} from '../storage'
import {merkeTeilGebuehr} from './gebuehren'
import {beobachte, erreichbar, nichtErreichbar} from './klaerung'

type Ctx = Parameters<typeof splitBearerIntoAmounts>[2] & {
  bearers: () => Bearer[]
}

// Beim Abspalten muss der Rest selbst ein Schein sein: mindestens 1 Sat (MIN_NOTE_MSAT der Ausgabestellen,
// Conformance 0.19). Ein Schein über 50,73 gibt darum keine 50 her — die Stelle antwortet „insufficient
// value“ (Gerhard am 150er, 2026-12-08). Vorher prüfen statt die Stelle fragen.
export const MIN_REST_MSAT = 1000
export const teilbar = (b: Bearer, msat: number): boolean =>
  b.amount === msat || b.amount - msat >= MIN_REST_MSAT
// der größte ganze Sat-Betrag, den ein Schein hergibt: ganz, wenn er glatt ist, sonst mit 1 Sat Rest
export const hoechstens = (b: Bearer): number =>
  Math.max(
    0,
    b.amount % 1000 === 0 ? b.amount / 1000 : 0,
    Math.floor((b.amount - MIN_REST_MSAT) / 1000)
  )
export const groessterBetrag = (scheine: Bearer[]): number =>
  Math.max(0, ...scheine.map(hoechstens))

// genau passender Schein, sonst der kleinste, von dem sich der Betrag abspalten lässt
export const waehleSchein = (
  verfuegbar: Bearer[],
  msat: number
): Bearer | null => {
  const passend = verfuegbar.find(b => b.amount === msat)
  if (passend) return passend
  const groessere = verfuegbar
    .filter(b => b.amount > msat && teilbar(b, msat))
    .sort((a, b) => a.amount - b.amount)
  return groessere[0] ?? null
}

// je Ausgabestelle, die msat decken kann, ihr Schein nach waehleSchein — die insgesamt gewählte vorn, dann
// die übrigen nach Namen (Bezahlen: „Bezahlt aus“ antippen wechselt, Gerhard 2026-10-29)
export const scheineJeStelle = (
  verfuegbar: Bearer[],
  msat: number
): Bearer[] => {
  const auto = waehleSchein(verfuegbar, msat)
  if (!auto) return []
  const andere = [...new Set(verfuegbar.map(b => serverOf(b.url)))]
    .filter(h => h !== serverOf(auto.url))
    .sort()
    .map(h =>
      waehleSchein(
        verfuegbar.filter(b => serverOf(b.url) === h),
        msat
      )
    )
    .filter((b): b is Bearer => !!b)
  return [auto, ...andere]
}

// den Schein über msat liefern; null = nicht entstanden (unklar → als Vorgang festgehalten)
export const scheinUeber = async (
  quelle: Bearer,
  msat: number,
  ctx: Ctx
): Promise<Bearer | null> => {
  if (quelle.amount === msat) return quelle
  const host = serverOf(quelle.url)
  if (!(await erreichbar(host))) throw new Error(nichtErreichbar(host))
  const {bearers, ...rest} = ctx
  let ergebnis: Awaited<ReturnType<typeof splitBearerIntoAmounts>> | undefined
  await beobachte('teilen', [quelle], bearers, async () => {
    ergebnis = await splitBearerIntoAmounts(
      quelle,
      [{amountMsat: msat}],
      rest,
      {
        plain: false
      }
    )
  })
  if (!ergebnis) return null
  merkeTeilGebuehr(host, ergebnis.lastFeeMsat)
  return ergebnis.parts[0]
}
