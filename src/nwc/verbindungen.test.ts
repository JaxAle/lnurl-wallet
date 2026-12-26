import {expect, it} from 'vitest'

import {limitAus} from './verbindungen'

it('Limit: leer = Vorschlag, Tausenderpunkt gilt, Unsinn wird abgelehnt', () => {
  expect(limitAus('  ', 5000)).toBe(5000)
  expect(limitAus('250', 1000)).toBe(250)
  expect(limitAus('5.000', 1)).toBe(5000)
  expect(limitAus('12 500', 1)).toBe(12500)
  for (const x of ['0', '-5', '2,5', '1.5', 'viel'])
    expect(limitAus(x, 1000)).toBeNull()
})
