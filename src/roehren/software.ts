// Fork (2026-12-11, Gerhard): welche Software eine Stelle betreibt. Das Protokoll nennt keine Version; die Stellen
// (lnurl-mint, FastAPI) beschreiben sich aber unter /openapi.json selbst — info.title und info.version, z. B.
// „lnurl-mint 0.14.0“. Nur Anzeige: nichts in der Wallet hängt davon ab. Gemerkt je Stelle (fork_software).
import {createSignal} from 'solid-js'
import {fetchJson} from '../lib/net'
import {serverOf} from '../lnurlcash'

type Software = {name: string; version: string; zuletzt: number}

const SCHLUESSEL = 'fork_software'

const lade = (): Record<string, Software> => {
  try {
    const roh = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? '{}')
    return roh && typeof roh === 'object' ? roh : {}
  } catch {
    return {}
  }
}

const [stand, setStand] = createSignal<Record<string, Software>>(lade())

const kurz = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() && v.length <= 60 ? v.trim() : null

export const softwareVon = (host: string): string | undefined => {
  const s = stand()[host.toLowerCase()]
  return s ? `${s.name} ${s.version}` : undefined
}

// Best effort: ohne Antwort bleibt die letzte bekannte Angabe stehen
export const holeSoftware = async (server: string): Promise<void> => {
  const host = serverOf(server).toLowerCase()
  try {
    const {status, body} = await fetchJson(new URL('/openapi.json', server))
    const name = kurz(body?.info?.title)
    const version = kurz(body?.info?.version)
    if (status !== 200 || !name || !version) return
    const neu = {...stand(), [host]: {name, version, zuletzt: Date.now()}}
    localStorage.setItem(SCHLUESSEL, JSON.stringify(neu))
    setStand(neu)
  } catch {
    /* Stelle ohne Selbstbeschreibung oder offline */
  }
}
