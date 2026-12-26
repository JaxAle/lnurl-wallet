import {expect, it, vi} from 'vitest'

import {
  bearbeiteAngaben,
  legeAn,
  limitAus,
  SCHLUESSEL,
  speichere,
  verbindungen,
  vergiss,
  widerrufe
} from './verbindungen'

const platte = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => platte.get(k) ?? null,
  setItem: (k: string, v: string) => void platte.set(k, v)
})

it('Limit: leer = Vorschlag, Tausenderpunkt gilt, Unsinn wird abgelehnt', () => {
  expect(limitAus('  ', 5000)).toBe(5000)
  expect(limitAus('250', 1000)).toBe(250)
  expect(limitAus('5.000', 1)).toBe(5000)
  expect(limitAus('12 500', 1)).toBe(12500)
  for (const x of ['0', '-5', '2,5', '1.5', 'viel'])
    expect(limitAus(x, 1000)).toBeNull()
})

it('Link bleibt bis zum Widerruf abrufbar, danach nicht mehr auf der Platte', () => {
  const {verbindung, link} = legeAn('Hopp', 5000, 100)
  expect(verbindungen().find(v => v.id === verbindung.id)?.link).toBe(link)
  expect(localStorage.getItem(SCHLUESSEL)).toContain(link)
  widerrufe(verbindung.id)
  expect(localStorage.getItem(SCHLUESSEL)).not.toContain('secret=')
})

it('Widerruf während einer Zahlung bleibt, Entferntes kommt nicht zurück', () => {
  const {verbindung: v} = legeAn('noStrudel', 5000, 100)
  const da = () => verbindungen().find(x => x.id === v.id)
  widerrufe(v.id)
  speichere({...v, ausgegebenMsat: 21_000})
  expect(da()).toMatchObject({ausgegebenMsat: 21_000})
  expect(da()!.widerrufen).toBeGreaterThan(0)
  expect(da()!.link).toBeUndefined()
  vergiss(v.id)
  speichere(v)
  expect(da()).toBeUndefined()
})

it('ändert den Stand der Platte: was ein anderer Tab anlegte, bleibt', () => {
  const {verbindung: a} = legeAn('A', 5000, 100)
  const fremd = {...a, id: 'fremd', name: 'aus Tab 2'}
  platte.set(
    SCHLUESSEL,
    JSON.stringify([...JSON.parse(platte.get(SCHLUESSEL)!), fremd])
  )
  speichere({...a, ausgegebenMsat: 1000})
  expect(verbindungen().map(x => x.id)).toContain('fremd')
})

it('Name und Limits ändern: überlebt eine laufende Zahlung, Ausgaben zählen weiter', () => {
  const {verbindung: v} = legeAn('Hopp', 5000, 100)
  const da = () => verbindungen().find(x => x.id === v.id)!
  bearbeiteAngaben(v.id, {
    name: ' Hopp Pixel ',
    limitMonatSats: 2000,
    limitZahlungSats: 50
  })
  // die Zahlung lief schon und speichert mit den alten Angaben
  speichere({...v, ausgegebenMsat: 21_000})
  expect(da()).toMatchObject({
    name: 'Hopp Pixel',
    limitMonatSats: 2000,
    limitZahlungSats: 50,
    ausgegebenMsat: 21_000,
    appPub: v.appPub
  })
})
