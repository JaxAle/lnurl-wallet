// Fork (2026-12-08, Gerhard): welche Runde eine Stelle spricht, für die Oberfläche (lib/runde.ts merkt sie sich)
import {createSignal} from 'solid-js'
import {beiRundenwechsel, rundenStand, type RundenStand} from '../lib/runde'

const [takt, setTakt] = createSignal(0)
beiRundenwechsel(() => setTakt(t => t + 1))

export const rundeDerStelle = (host: string): RundenStand | undefined => {
  takt()
  return rundenStand(host)
}

const tag = (ms: number): string =>
  new Date(ms).toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit'})

export const rundenWort = (host: string): string => {
  const r = rundeDerStelle(host)
  if (!r) return 'noch nicht erkannt'
  return r.runde === 'neu' ? 'aktuell' : 'veraltet'
}

// `seit` ist, wann diese Wallet die Runde zum ersten Mal so gesehen hat — nicht, wann die Stelle umgestellt hat
const gesehen = (r: RundenStand): string =>
  tag(r.seit) === tag(r.zuletzt)
    ? `erkannt ${tag(r.seit)}`
    : `erkannt ${tag(r.seit)}, bestätigt ${tag(r.zuletzt)}`

export const rundenUnter = (host: string): string => {
  const r = rundeDerStelle(host)
  if (!r)
    return 'zeigt sich nach „Angaben aktualisieren“ — die Stelle nennt keine Versionsnummer'
  return r.runde === 'neu'
    ? `Stand Dezember 2026 · ${gesehen(r)}`
    : `älterer Stand — die Stelle ist noch nicht umgestellt, die Wallet bedient sie weiter · ${gesehen(r)}`
}

export const istAlteRunde = (host: string): boolean =>
  rundeDerStelle(host)?.runde === 'alt'
