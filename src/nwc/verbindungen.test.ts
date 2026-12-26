import {expect, it, vi} from 'vitest'

import {
  legeAn,
  limitAus,
  SCHLUESSEL,
  verbindungen,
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
