// NWC-Verbindungen (NIP-47): je App eine Verbindung mit eigenem Dienst-Schlüssel und Limit.
// Dauerhaft gespeichert wird nur der öffentliche Schlüssel der App. Ihr Geheimnis steht im Link und ist
// das Zahlungsrecht; die Wallet behält ihn nur, bis die App sich zum ersten Mal meldet (dienst.ts) oder
// die Verbindung widerrufen wird — so lange lässt er sich noch einmal zeigen (Gerhard 2026-12-26). Der Dienst-Schlüssel liest nur Anfragen, er kann
// nichts ausgeben. Rein bis auf localStorage, damit eine native Hülle es übernehmen kann.
import {createSignal} from 'solid-js'

import {neuerSchluessel, pubVon} from './ereignis'

export const SCHLUESSEL = 'fork_nwc'
export const MONAT_VORSCHLAG = 5000
export const JE_VORSCHLAG = 1000
export const RELAY_VORGABE = 'wss://relay.getalby.com/v1'
export const METHODEN = ['pay_invoice', 'get_balance', 'get_info'] as const
export type Methode = (typeof METHODEN)[number]

export type Antwort = {
  result_type: string
  error?: {code: string; message: string}
  result?: Record<string, unknown>
}

export type Verbindung = {
  id: string
  name: string
  dienstPriv: string
  appPub: string
  relay: string
  limitMonatSats: number
  limitZahlungSats: number
  angelegt: number
  widerrufen?: number
  link?: string
  zuletzt?: number
  // Ausgaben im laufenden Monat, inkl. Gebühren und unklarer Zahlungen (Profil: MUST debit on unknown)
  monat: string
  ausgegebenMsat: number
  // schon beantwortete Anfragen: dieselbe Antwort noch einmal statt doppelt zahlen
  beantwortet: Record<string, {zeit: number; antwort: Antwort}>
}

export const monatVon = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 7)

const lies = (): Verbindung[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

const [alle, setAlle] = createSignal<Verbindung[]>(lies())
export const verbindungen = alle
export const aktive = () => alle().filter(v => !v.widerrufen)

// Geändert wird immer der Stand der Platte, nicht der im Speicher: ein zweiter Tab kann inzwischen
// etwas angelegt oder widerrufen haben.
export const nachlesen = (): void => void setAlle(lies())
const aendere = (f: (v: Verbindung[]) => Verbindung[]): void => {
  const neu = f(lies())
  localStorage.setItem(SCHLUESSEL, JSON.stringify(neu))
  setAlle(neu)
}
if (typeof window !== 'undefined')
  window.addEventListener('storage', e => {
    if (e.key === SCHLUESSEL || e.key === null) nachlesen()
  })

// Neuer Stand einer bestehenden Verbindung — vor jeder Antwort aufrufen: was ausgegeben wurde, steht auf
// der Platte, bevor die App es erfährt. Ein Widerruf während einer laufenden Zahlung bleibt bestehen,
// eine inzwischen entfernte Verbindung kommt nicht zurück; Name und Limits ändert nur bearbeiteAngaben().
export const speichere = (v: Verbindung): void =>
  aendere(da =>
    da.map(x =>
      x.id !== v.id
        ? x
        : {
            ...v,
            name: x.name,
            limitMonatSats: x.limitMonatSats,
            limitZahlungSats: x.limitZahlungSats,
            ...(x.widerrufen ? {widerrufen: x.widerrufen, link: undefined} : {})
          }
    )
  )

// Name und Limits nachträglich ändern (Gerhard 2026-12-26). Die App merkt davon nichts, ihr Link gilt
// weiter; was diesen Monat schon ausgegeben ist, zählt weiter mit.
export const bearbeiteAngaben = (
  id: string,
  neu: Pick<Verbindung, 'name' | 'limitMonatSats' | 'limitZahlungSats'>
): void =>
  aendere(da =>
    da.map(x =>
      x.id === id ? {...x, ...neu, name: neu.name.trim() || x.name} : x
    )
  )

export const verbindungsLink = (
  v: Pick<Verbindung, 'dienstPriv' | 'relay'>,
  geheim: string
) =>
  `nostr+walletconnect://${pubVon(v.dienstPriv)}?relay=${encodeURIComponent(v.relay)}&secret=${geheim}`

// Eingabe eines Limits: leer = Vorschlag, „5.000“ und „5 000“ gelten als 5000, alles andere null
export const limitAus = (text: string, vorschlag: number): number | null => {
  const t = text.trim()
  if (!t) return vorschlag
  if (!/^\d+$|^\d{1,3}([. ]\d{3})+$/.test(t)) return null
  const n = Number(t.replace(/[. ]/g, ''))
  return n > 0 && Number.isSafeInteger(n) ? n : null
}

export const legeAn = (
  name: string,
  limitMonatSats: number,
  limitZahlungSats: number,
  relay = RELAY_VORGABE,
  jetzt = Date.now()
): {verbindung: Verbindung; link: string} => {
  const geheim = neuerSchluessel()
  const v: Verbindung = {
    id: crypto.randomUUID(),
    name: name.trim() || 'App',
    dienstPriv: neuerSchluessel(),
    appPub: pubVon(geheim),
    relay,
    limitMonatSats,
    limitZahlungSats,
    angelegt: jetzt,
    monat: monatVon(jetzt),
    ausgegebenMsat: 0,
    beantwortet: {}
  }
  const link = verbindungsLink(v, geheim)
  aendere(da => [...da, {...v, link}])
  return {verbindung: {...v, link}, link}
}

export const widerrufe = (id: string, jetzt = Date.now()): void => {
  aendere(da =>
    da.map(v => (v.id === id ? {...v, widerrufen: jetzt, link: undefined} : v))
  )
}

export const vergiss = (id: string): void => {
  aendere(da => da.filter(x => x.id !== id))
}

// im neuen Monat beginnt das Limit von vorn
export const imMonat = (v: Verbindung, jetzt = Date.now()): Verbindung =>
  v.monat === monatVon(jetzt)
    ? v
    : {...v, monat: monatVon(jetzt), ausgegebenMsat: 0}
