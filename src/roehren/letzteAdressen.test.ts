import {beforeEach, describe, expect, it} from 'vitest'

const speicher = new Map<string, string>()
;(globalThis as {localStorage?: unknown}).localStorage = {
  getItem: (k: string) => speicher.get(k) ?? null,
  setItem: (k: string, v: string) => void speicher.set(k, v),
  removeItem: (k: string) => void speicher.delete(k)
}
const {letzteAdressen, merkeAdresse, vergissAdresse} =
  await import('./letzteAdressen')

describe('Zuletzt bezahlte Adressen', () => {
  beforeEach(() => {
    for (const a of letzteAdressen()) vergissAdresse(a)
  })
  it('die neueste vorn, ohne Doppelte, klein geschrieben', () => {
    merkeAdresse('a@x.at')
    merkeAdresse('B@x.at')
    merkeAdresse('a@x.at')
    expect(letzteAdressen()).toEqual(['a@x.at', 'b@x.at'])
  })
  it('höchstens fünf', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) merkeAdresse(`n${n}@x.at`)
    expect(letzteAdressen()).toEqual([
      'n6@x.at',
      'n5@x.at',
      'n4@x.at',
      'n3@x.at',
      'n2@x.at'
    ])
  })
  it('✕ entfernt eine, bleibt gespeichert', () => {
    merkeAdresse('a@x.at')
    merkeAdresse('b@x.at')
    vergissAdresse('a@x.at')
    expect(letzteAdressen()).toEqual(['b@x.at'])
    expect(JSON.parse(speicher.get('fork_letzte_adressen')!)).toEqual([
      'b@x.at'
    ])
  })
})
