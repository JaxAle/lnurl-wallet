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

// vor jeder Antwort aufrufen: was ausgegeben wurde, steht auf der Platte, bevor die App es erfährt
export const speichere = (v: Verbindung): void => {
  const neu = alle().some(x => x.id === v.id)
    ? alle().map(x => (x.id === v.id ? v : x))
    : [...alle(), v]
  localStorage.setItem(SCHLUESSEL, JSON.stringify(neu))
  setAlle(neu)
}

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
  speichere({...v, link})
  return {verbindung: {...v, link}, link}
}

export const widerrufe = (id: string, jetzt = Date.now()): void => {
  const v = alle().find(x => x.id === id)
  if (v) speichere({...v, widerrufen: jetzt, link: undefined})
}

export const vergiss = (id: string): void => {
  const neu = alle().filter(x => x.id !== id)
  localStorage.setItem(SCHLUESSEL, JSON.stringify(neu))
  setAlle(neu)
}

// im neuen Monat beginnt das Limit von vorn
export const imMonat = (v: Verbindung, jetzt = Date.now()): Verbindung =>
  v.monat === monatVon(jetzt)
    ? v
    : {...v, monat: monatVon(jetzt), ausgegebenMsat: 0}
