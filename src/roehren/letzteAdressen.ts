// Zuletzt bezahlte Lightning-Adressen (Gerhard, 2026-12-08): die letzten fünf, nur in diesem Browser —
// unter dem Feld der Bezahlen-Seite zum Antippen. Kein Adressbuch, keine Namen.
import {createSignal, untrack} from 'solid-js'

const SCHLUESSEL = 'fork_letzte_adressen'
export const HOECHSTENS = 5

const lies = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? '[]')
    return Array.isArray(v)
      ? v.filter((a): a is string => typeof a === 'string').slice(0, HOECHSTENS)
      : []
  } catch {
    return []
  }
}

const [letzteAdressen, setze] = createSignal<string[]>(lies())
export {letzteAdressen}

const schreibe = (liste: string[]) => {
  setze(liste)
  try {
    localStorage.setItem(SCHLUESSEL, JSON.stringify(liste))
  } catch {
    // voller oder gesperrter Speicher: die Liste gilt dann nur bis zum Neuladen
  }
}

// vorne einreihen, Doppelte und alles über fünf fallen weg
export const merkeAdresse = (adresse: string): void => {
  const a = adresse.trim().toLowerCase()
  if (!a) return
  // untrack: aus einem Effekt gerufen, darf das Lesen der Liste ihn nicht neu auslösen — sonst schreibt er
  // sich endlos selbst (im Browser: „Maximum call stack size exceeded“ nach dem Bezahlen)
  const bisher = untrack(letzteAdressen)
  schreibe([a, ...bisher.filter(x => x !== a)].slice(0, HOECHSTENS))
}

export const vergissAdresse = (adresse: string): void =>
  schreibe(letzteAdressen().filter(x => x !== adresse))
