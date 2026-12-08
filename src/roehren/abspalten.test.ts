// Bezahlen: welche Ausgabestellen den Betrag decken können (Gerhard, 2026-10-29)
import {describe, expect, it} from 'vitest'

import type {Bearer} from '../storage'
import {groessterBetrag, scheineJeStelle, waehleSchein} from './abspalten'

const s = (id: string, host: string, sats: number): Bearer => ({
  id,
  url: `https://${host}/lnurlw/x?k1=${id}`,
  callback: '',
  amount: sats * 1000,
  verified: true,
  createdAt: 0,
  updatedAt: 0
})

describe('scheineJeStelle', () => {
  const scheine = [
    s('a', 'mint.600.wtf', 500),
    s('b', 'mint.600.wtf', 60),
    s('c', 'lnurl.21linz.at', 25),
    s('d', 'minty.exe.xyz', 49)
  ]

  it('genau passender Schein vorn, dann je Stelle der kleinste größere', () => {
    expect(scheineJeStelle(scheine, 25_000).map(b => b.id)).toEqual([
      'c',
      'b',
      'd'
    ])
  })

  it('eine Stelle, die den Betrag nicht deckt, fehlt', () => {
    expect(scheineJeStelle(scheine, 60_000).map(b => b.id)).toEqual(['b'])
    expect(scheineJeStelle(scheine, 100_000).map(b => b.id)).toEqual(['a'])
  })

  it('niemand deckt den Betrag → leer', () => {
    expect(scheineJeStelle(scheine, 600_000)).toEqual([])
  })
})

// Gerhard am 150er, 2026-12-08: 50 von einem Schein über 50,73 → „insufficient value“ (Rest unter 1 Sat)
describe('Rest beim Abspalten mindestens 1 Sat', () => {
  const krumm = {...s('k', 'mint.600.wtf', 0), amount: 50_730}
  it('ein Schein über 50,73 gibt höchstens 49 her', () => {
    expect(waehleSchein([krumm], 50_000)).toBeNull()
    expect(waehleSchein([krumm], 49_000)?.id).toBe('k')
    expect(groessterBetrag([krumm])).toBe(49)
  })
  it('ein glatter Schein geht ganz oder mit mindestens 1 Sat Rest', () => {
    const glatt = s('g', 'mint.600.wtf', 50)
    expect(groessterBetrag([glatt])).toBe(50)
    expect(waehleSchein([glatt], 50_000)?.id).toBe('g')
    expect(waehleSchein([glatt], 49_000)?.id).toBe('g')
    expect(waehleSchein([{...glatt, amount: 50_500}], 50_000)).toBeNull()
  })
})
