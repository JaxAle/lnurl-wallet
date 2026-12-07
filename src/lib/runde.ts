// Fork (2026-12-07): Welche Runde spricht eine Stelle? mint.600.wtf läuft seit Anfang Dezember auf der neuen
// (Original v0.22, luds b071263 / Conformance 0.19), lnurl.21linz.at noch auf der alten. Der Fork bedient beide:
//  - neu: Angaben der Stelle (mintPubkey, c, withdrawLink, fees) stehen im Objekt `lnurlcash`; ein Tausch
//    (Erneuern, Teilen, Zusammenlegen) ist ein POST mit k1…, p, amount, p im Body, Zertifikate als Liste `c`.
//  - alt: Angaben oben in der Antwort; Tausch als GET mit p1/p2 in der Adresse, Zertifikate c/c2.
// Erkannt wird die Runde an der Antwort selbst (merkeRunde) oder einmal je Stelle an ihrem payRequest.
export type Runde = 'alt' | 'neu'

const runden = new Map<string, Runde>()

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
    if (
      body &&
      typeof body === 'object' &&
      hostVon(url) &&
      !runden.has(hostVon(url))
    )
      runden.set(hostVon(url), 'alt')
    return body
  }
  runden.set(hostVon(url), 'neu')
  const oben: any = {...body}
  for (const k of ['mintPubkey', 'c', 'withdrawLink', 'fees'])
    if (lc[k] !== undefined) oben[k] = lc[k]
  return oben
}

export const bekannteRunde = (url: string): Runde | undefined =>
  runden.get(hostVon(url))

// Ohne eigene Anfrage: bekannt aus einer früheren Antwort der Stelle (flach), sonst die alte Runde. Ein Tausch
// auf dem alten Weg wird von einer Stelle der neuen Runde mit „A swap is a POST …“ abgelehnt, ohne ausgeführt
// zu werden — callbackRequest schaltet dann um und merkt es sich.
export const rundeVon = (url: string): Runde => bekannteRunde(url) ?? 'alt'

export const setzeRunde = (url: string, r: Runde): void => {
  runden.set(hostVon(url), r)
}

// nur für Tests
export const vergissRunden = (): void => runden.clear()
