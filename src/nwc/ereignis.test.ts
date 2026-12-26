import {describe, expect, it} from 'vitest'
import {echt, neuerSchluessel, pubVon, signiere, tag} from './ereignis'
import {entschluessele04, verschluessele04} from './nip04'

describe('Nostr-Ereignisse', () => {
  it('signiert und prüft, Änderung fällt auf', () => {
    const k = neuerSchluessel()
    const e = signiere({kind: 23195, tags: [['p', 'ab']], content: 'x'}, k)
    expect(e.pubkey).toBe(pubVon(k))
    expect(echt(e)).toBe(true)
    expect(echt({...e, content: 'y'})).toBe(false)
    expect(tag(e, 'p')).toBe('ab')
  })
  it('bekannte Kennung (NIP-01-Serialisierung)', () => {
    const k = '0000000000000000000000000000000000000000000000000000000000000003'
    const e = signiere(
      {kind: 1, tags: [], content: 'hallo', created_at: 1700000000},
      k
    )
    // Kennung ist sha256 über [0,pubkey,created_at,kind,tags,content]
    expect(e.pubkey).toBe(
      'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9'
    )
    expect(echt(e)).toBe(true)
  })
})

describe('NIP-04', () => {
  it('beide Seiten verstehen einander', () => {
    const a = neuerSchluessel()
    const b = neuerSchluessel()
    const c = verschluessele04('{"method":"get_info"}', a, pubVon(b))
    expect(c).toContain('?iv=')
    expect(entschluessele04(c, b, pubVon(a))).toBe('{"method":"get_info"}')
  })
})
