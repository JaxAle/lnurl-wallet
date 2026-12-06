// Als App speichern (Gerhard, 2026-12-06): die Scheine liegen im Speicher des Browsers. Safari löscht den
// Speicher einer Webseite nach 7 Tagen ohne Besuch, Android darf ihn bei Platzmangel räumen — als App vom
// Home-Bildschirm gilt beides nicht. Darum: erkennen, ob die Wallet als App läuft, dazu anleiten, unter
// Android/Chromium den Installieren-Dialog anbieten und den Browser um dauerhaften Speicher bitten.
import {createSignal} from 'solid-js'

export const istApp = (): boolean => {
  try {
    if (globalThis.matchMedia?.('(display-mode: standalone)').matches)
      return true
  } catch {
    // ohne matchMedia: weiter unten
  }
  return (navigator as {standalone?: boolean}).standalone === true
}

export type System = 'ios' | 'android' | 'andere'
export const system = (): System => {
  const ua = navigator.userAgent
  // iPad mit „Desktop-Website“ meldet sich als Mac — erkennbar am Touchscreen
  if (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  )
    return 'ios'
  if (/Android/.test(ua)) return 'android'
  return 'andere'
}

// Chromium (Android, auch Vanadium) bietet das Installieren über ein Ereignis an — merken, ein Knopf zeigt es
type Angebot = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<unknown>
}
let angebot: Angebot | null = null
const [kannInstallieren, setKannInstallieren] = createSignal(false)
const [installiert, setInstalliert] = createSignal(false)
export {kannInstallieren, installiert}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    angebot = e as Angebot
    setKannInstallieren(true)
  })
  window.addEventListener('appinstalled', () => {
    angebot = null
    setKannInstallieren(false)
    setInstalliert(true)
  })
}

export const installiere = async (): Promise<void> => {
  const a = angebot
  if (!a) return
  angebot = null
  setKannInstallieren(false)
  await a.prompt()
  await a.userChoice
}

// Bitte um dauerhaften Speicher — der Browser entscheidet selbst (Chrome: als App oder oft besucht; Safari:
// meist erst als App). Kein Fehler, wenn es fehlt.
export const bitteUmDauerhaftenSpeicher = async (): Promise<boolean> => {
  try {
    const s = navigator.storage
    if (!s?.persist) return false
    if (await s.persisted?.()) return true
    return await s.persist()
  } catch {
    return false
  }
}
