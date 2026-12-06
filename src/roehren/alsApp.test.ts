// Als App speichern (Gerhard, 2026-12-06): Erkennung von App-Betrieb und System
import {describe, expect, it} from 'vitest'

import {bitteUmDauerhaftenSpeicher, istApp, system} from './alsApp'

// jsdom kennt manche Eigenschaften nicht — für den Test direkt setzen
const setze = (o: object, k: string, v: unknown) =>
  Object.defineProperty(o, k, {value: v, configurable: true, writable: true})
const ua = (s: string, touch = 0) => {
  setze(navigator, 'userAgent', s)
  setze(navigator, 'maxTouchPoints', touch)
}

describe('alsApp', () => {
  it('erkennt iPhone, iPad als Mac mit Touch, Android und den Rechner', () => {
    ua('Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)')
    expect(system()).toBe('ios')
    ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)
    expect(system()).toBe('ios')
    ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)
    expect(system()).toBe('andere')
    ua('Mozilla/5.0 (Linux; Android 16; Pixel 9a)')
    expect(system()).toBe('android')
    ua('Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:140.0) Firefox/140.0')
    expect(system()).toBe('andere')
  })

  it('als App: display-mode standalone oder navigator.standalone (iOS)', () => {
    setze(globalThis, 'matchMedia', () => ({matches: true}))
    expect(istApp()).toBe(true)
    setze(globalThis, 'matchMedia', () => ({matches: false}))
    expect(istApp()).toBe(false)
    setze(navigator, 'standalone', true)
    expect(istApp()).toBe(true)
    setze(navigator, 'standalone', undefined)
    setze(globalThis, 'matchMedia', undefined)
    expect(istApp()).toBe(false)
  })

  it('dauerhafter Speicher: fragt nur, wenn noch nicht dauerhaft; ohne Schnittstelle kein Fehler', async () => {
    let gefragt = 0
    setze(navigator, 'storage', {
      persisted: async () => false,
      persist: async () => (++gefragt, true)
    })
    expect(await bitteUmDauerhaftenSpeicher()).toBe(true)
    expect(gefragt).toBe(1)
    setze(navigator, 'storage', {
      persisted: async () => true,
      persist: async () => (++gefragt, true)
    })
    expect(await bitteUmDauerhaftenSpeicher()).toBe(true)
    expect(gefragt).toBe(1)
    setze(navigator, 'storage', undefined)
    expect(await bitteUmDauerhaftenSpeicher()).toBe(false)
  })
})
