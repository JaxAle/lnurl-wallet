import {describe, expect, it} from 'vitest'

import {fromBech32Lnurl} from '../lib/urls'

const speicher = new Map<string, string>()
;(globalThis as {localStorage?: unknown}).localStorage = {
  getItem: (k: string) => speicher.get(k) ?? null,
  setItem: (k: string, v: string) => void speicher.set(k, v),
  removeItem: (k: string) => void speicher.delete(k)
}
const {adresseLnurl, adresseText} = await import('./abholen')

describe('Deine Adresse', () => {
  const a = {
    server: 'https://mint.600.wtf',
    username: '150er',
    registeredAt: 0
  }
  it('zeigt name@stelle', () => {
    expect(adresseText(a)).toBe('150er@mint.600.wtf')
  })
  it('der QR trägt den LNURL-Zahlungscode der Adresse (LUD-16 → .well-known/lnurlp)', () => {
    const l = adresseLnurl(a)
    expect(l.startsWith('LNURL1')).toBe(true)
    expect(fromBech32Lnurl(l)).toBe(
      'https://mint.600.wtf/.well-known/lnurlp/150er'
    )
  })
})
