import {describe, expect, it} from 'vitest'
import {bytesToHex, hexToBytes} from '@noble/hashes/utils.js'
import {secp256k1} from '@noble/curves/secp256k1.js'
import v from './nip44.vectors.json'
import {
  entschluessele,
  gepolsterteLaenge,
  gespraechsSchluessel,
  verschluessele
} from './nip44'

const pubVon = (priv: string) =>
  bytesToHex(secp256k1.getPublicKey(hexToBytes(priv)).subarray(1))

describe('NIP-44 v2 (offizielle Vektoren)', () => {
  it('Gesprächsschlüssel', () => {
    for (const t of v.conversation)
      expect(bytesToHex(gespraechsSchluessel(t.sec1, t.pub2))).toBe(
        t.conversation_key
      )
  })
  it('Polsterlänge', () => {
    for (const [n, p] of v.padded) expect(gepolsterteLaenge(n)).toBe(p)
  })
  it('verschlüsseln und entschlüsseln', () => {
    for (const t of v.encrypt) {
      const k = gespraechsSchluessel(t.sec1, pubVon(t.sec2))
      expect(bytesToHex(k)).toBe(t.conversation_key)
      expect(verschluessele(t.plaintext, k, hexToBytes(t.nonce))).toBe(
        t.payload
      )
      expect(entschluessele(t.payload, k)).toBe(t.plaintext)
      // und von der anderen Seite her derselbe Schlüssel
      expect(bytesToHex(gespraechsSchluessel(t.sec2, pubVon(t.sec1)))).toBe(
        t.conversation_key
      )
    }
  })
  it('lehnt kaputte Nachrichten ab', () => {
    for (const t of v.invalidDecrypt)
      expect(() =>
        entschluessele(t.payload, hexToBytes(t.conversation_key))
      ).toThrow()
  })
})
