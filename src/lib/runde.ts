// Fork (2026-12-07): Welche Runde spricht eine Stelle? mint.600.wtf läuft seit Anfang Dezember auf der neuen
// (Original v0.22, luds b071263 / Conformance 0.19), lnurl.21linz.at noch auf der alten. Der Fork bedient beide:
//  - neu: Angaben der Stelle (mintPubkey, c, withdrawLink, fees) stehen im Objekt `lnurlcash`; ein Tausch
//    (Erneuern, Teilen, Zusammenlegen) ist ein POST mit k1…, p, amount, p im Body, Zertifikate als Liste `c`.
//  - alt: Angaben oben in der Antwort; Tausch als GET mit p1/p2 in der Adresse, Zertifikate c/c2.
// Erkannt wird die Runde an der Antwort selbst (merkeRunde) oder einmal je Stelle an ihrem payRequest.
export type Runde = 'alt' | 'neu'

// Fork (2026-12-08, Gerhard): die erkannte Runde bleibt gemerkt (localStorage), damit die Liste der Ausgabestellen
// sie zeigen und alte Stellen markieren kann. Eine Versionsnummer nennen die Stellen nicht — erkannt wird allein
// an der Form der Antwort. `seit`: seit wann die Stelle so antwortet (soweit diese Wallet es weiß), `zuletzt`:
// letzte Antwort, die das bestätigt hat.
export type RundenStand = {runde: Runde; seit: number; zuletzt: number}

const SCHLUESSEL = 'fork_runden'
const STUNDE_MS = 60 * 60 * 1000

const speicher = (): Storage | undefined => {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

const lade = (): Map<string, RundenStand> => {
  const m = new Map<string, RundenStand>()
  try {
    const roh = JSON.parse(speicher()?.getItem(SCHLUESSEL) ?? '{}')
    for (const [host, v] of Object.entries<any>(roh ?? {}))
      if (
        (v?.runde === 'alt' || v?.runde === 'neu') &&
        typeof v.seit === 'number' &&
        typeof v.zuletzt === 'number'
      )
        m.set(host, {runde: v.runde, seit: v.seit, zuletzt: v.zuletzt})
  } catch {
    /* kaputter Eintrag — neu erkennen */
  }
  return m
}

const runden = lade()
const zuhoerer = new Set<() => void>()

const sichere = (): void => {
  try {
    speicher()?.setItem(SCHLUESSEL, JSON.stringify(Object.fromEntries(runden)))
  } catch {
    /* voll oder gesperrt — gilt bis zum Neuladen */
  }
}

const merke = (host: string, r: Runde, jetzt = Date.now()): void => {
  if (!host) return
  const vorher = runden.get(host)
  if (vorher?.runde === r && jetzt - vorher.zuletzt < STUNDE_MS) return
  runden.set(host, {
    runde: r,
    seit: vorher?.runde === r ? vorher.seit : jetzt,
    zuletzt: jetzt
  })
  sichere()
  if (vorher?.runde !== r) for (const f of zuhoerer) f()
}

export const beiRundenwechsel = (f: () => void): (() => void) => {
  zuhoerer.add(f)
  return () => zuhoerer.delete(f)
}

export const rundenStand = (url: string): RundenStand | undefined =>
  runden.get(hostVon(url) || url.toLowerCase())

const hostVon = (url: string): string => {
  try {
    return new URL(url.replace(/^lnurlw:/i, 'https:')).host.toLowerCase()
  } catch {
    return ''
  }
}

// Antwort der neuen Runde auf die Form der alten bringen (Felder aus `lnurlcash` nach oben, oben Stehendes
// gewinnt nicht — die neue Runde gilt) und die Runde der Stelle merken. Alte Antworten bleiben unverändert.
export const flach = (url: string, body: any): any => {
  const lc = body?.lnurlcash
  if (!lc || typeof lc !== 'object' || Array.isArray(lc)) {
    // eine Fehlerantwort sagt nichts über die Runde; die alte wird nur aus pay-/withdrawRequest geschlossen
    if (typeof body?.tag === 'string' && rundeVon(url) === 'alt')
      merke(hostVon(url), 'alt')
    return body
  }
  merke(hostVon(url), 'neu')
  const oben: any = {...body}
  for (const k of ['mintPubkey', 'c', 'withdrawLink', 'fees'])
    if (lc[k] !== undefined) oben[k] = lc[k]
  return oben
}

export const bekannteRunde = (url: string): Runde | undefined =>
  runden.get(hostVon(url))?.runde

// Ohne eigene Anfrage: bekannt aus einer früheren Antwort der Stelle (flach), sonst die alte Runde. Ein Tausch
// auf dem alten Weg wird von einer Stelle der neuen Runde mit „A swap is a POST …“ abgelehnt, ohne ausgeführt
// zu werden — callbackRequest schaltet dann um und merkt es sich.
export const rundeVon = (url: string): Runde => bekannteRunde(url) ?? 'alt'

export const setzeRunde = (url: string, r: Runde): void =>
  merke(hostVon(url), r)

// nur für Tests
export const vergissRunden = (): void => {
  runden.clear()
  sichere()
}
