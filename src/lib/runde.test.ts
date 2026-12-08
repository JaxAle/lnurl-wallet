import {beforeEach, describe, expect, it, vi} from 'vitest'

const ablage = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => ablage.get(k) ?? null,
  setItem: (k: string, v: string) => void ablage.set(k, v),
  removeItem: (k: string) => void ablage.delete(k),
  clear: () => ablage.clear(),
  key: () => null,
  length: 0
} as Storage

const r = await import('./runde')

describe('Runde je Stelle', () => {
  beforeEach(() => r.vergissRunden())

  it('erkennt neu am Objekt lnurlcash und merkt es dauerhaft', () => {
    const f = vi.fn()
    const weg = r.beiRundenwechsel(f)
    r.flach('https://mint.600.wtf/.well-known/lnurlp/mint', {
      tag: 'payRequest',
      lnurlcash: {mintPubkey: 'ab'}
    })
    weg()
    expect(r.rundenStand('mint.600.wtf')?.runde).toBe('neu')
    expect(JSON.parse(ablage.get('fork_runden')!)['mint.600.wtf'].runde).toBe(
      'neu'
    )
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('schließt alt nur aus einem payRequest, nicht aus einer Fehlerantwort', () => {
    r.flach('https://lnurl.21linz.at/x', {status: 'ERROR', reason: 'nope'})
    expect(r.rundenStand('lnurl.21linz.at')).toBeUndefined()
    r.flach('https://lnurl.21linz.at/x', {tag: 'payRequest', mintPubkey: 'ab'})
    expect(r.rundenStand('lnurl.21linz.at')?.runde).toBe('alt')
  })

  it('eine umgestellte Stelle wechselt von alt auf neu, seit beginnt neu', () => {
    r.flach('https://lnurl.21linz.at/x', {tag: 'payRequest'})
    const alt = r.rundenStand('lnurl.21linz.at')!
    r.flach('https://lnurl.21linz.at/x', {tag: 'payRequest', lnurlcash: {}})
    const neu = r.rundenStand('lnurl.21linz.at')!
    expect(neu.runde).toBe('neu')
    expect(neu.seit).toBeGreaterThanOrEqual(alt.seit)
    // eine spätere Antwort ohne lnurlcash stuft eine bekannte neue Stelle nicht zurück
    r.flach('https://lnurl.21linz.at/x', {tag: 'payRequest'})
    expect(r.rundenStand('lnurl.21linz.at')?.runde).toBe('neu')
  })
})
