// Fork (2026-12-08): neue Adressen (anteile.ts) gegen luds' 26-vectors.json (derivation[1], registration) —
// Werte wörtlich aus dem Original v0.22 (src/lib/vectors/26-vectors.json).
import {describe, expect, it} from 'vitest'
import {HDKey} from '@scure/bip32'
import {bytesToHex, hexToBytes} from '@noble/hashes/utils.js'
import {
  anteilKnoten,
  anteilScheinGeheimnis,
  anteilScheinQ,
  anteilVon,
  decodeAnteilCx1,
  encodeAnteilCx1,
  istGueltigerName,
  nachweisText,
  stellenWurzel,
  unterschreibeNachweis
} from './anteile'

const SEED =
  'fffcf9f6f3f0edeae7e4e1dedbd8d5d2cfccc9c6c3c0bdbab7b4b1aeaba8a5a29f9c999693908d8a8784817e7b7875726f6c696663605d5a5754514e4b484542'
const CX1_0 =
  'cx18aghckkhav720au2580rzzp22htwhk93lk2nasejseld6xnlswfs87hlh8emj9p4mg3mkrqyqhlufhj2lk0pjnfufwd89xz3cz9lt0csjgye9y'
const CX1_1 =
  'cx17m2q3d66ulmu5fctjcmj9ujrewzycvxje867mp3ljvdtm9ayy6lqy7wrfw8aelrlw3xl2z9s4neaazmwp676fsrt38j2h6pk0gekennv3tgm8h'

const wurzel = () =>
  stellenWurzel(
    HDKey.fromMasterSeed(hexToBytes(SEED)).derive("m/139'"),
    'https://cash.example.com'
  )

describe('Adressen der neuen Runde (26-vectors)', () => {
  it('leitet Anteil 0 und 1, ihre cx1 und Scheine ab', () => {
    const k0 = anteilKnoten(wurzel(), 0)
    expect(bytesToHex(k0.privateKey!)).toBe(
      '860dac849b6fc77454fdd6008ef51eabba0586b09451457fae6af3784d0f518b'
    )
    expect(encodeAnteilCx1(anteilVon(k0))).toBe(CX1_0)
    expect(encodeAnteilCx1(anteilVon(anteilKnoten(wurzel(), 1)))).toBe(CX1_1)
    const a = decodeAnteilCx1(CX1_0)!
    expect(bytesToHex(anteilScheinQ(a, 0))).toBe(
      '4381a98c04c9473a7647fc1d6fc05becc1870cc5033c1fe0f41730b51e572c88'
    )
    expect(bytesToHex(anteilScheinGeheimnis(k0, 0))).toBe(
      'eea72e60497bd611624ea6d8e28322e92471a433d4db45bdec77147b48c1d290'
    )
    expect(decodeAnteilCx1('cx1qqqq')).toBeNull()
  })

  it('unterschreibt Anmelden, Umziehen und Freigeben wie die Vektoren', () => {
    const k0 = anteilKnoten(wurzel(), 0)
    const k1 = anteilKnoten(wurzel(), 1)
    const s = 'https://cash.example.com:443'
    expect(nachweisText('register', s, 'alice', CX1_0)).toBe(
      `cash.example.com:alice:${CX1_0}`
    )
    expect(
      unterschreibeNachweis(k0.privateKey!, 'register', s, 'alice', CX1_0)
    ).toBe(
      'b0c69254cc572c06258070197da2116a1bf6819e54291c9665d70363186fa520456e9f1e87cbc7fec20643eda201f833edefe35354c0dcf6dba1b614fa3d53f8'
    )
    expect(
      unterschreibeNachweis(k0.privateKey!, 'update', s, 'alice', CX1_1)
    ).toBe(
      '7e29a2399100558fdcb370c8ccd9cb0a39bf090d3fcb8b0f4e8b59f7a7d3ac069dadee508c6e04fe4b29dc07527fd18cfadf94588739f1014c73a59fb194a13f'
    )
    expect(
      unterschreibeNachweis(k1.privateKey!, 'register', s, 'alice', CX1_1)
    ).toBe(
      'd6f87ce2969d0b5f1948fa28f1314e72b453d3c21b9a2c3e6c25dfa8ef05c0058288c5f7c106d6665819ffec76a06cb0434446c79fff8b9bb4fa6a69cc3b26e8'
    )
    expect(
      unterschreibeNachweis(k1.privateKey!, 'unregister', s, 'alice')
    ).toBe(
      'dab3f03f4558881869e4026e12882b90baebb4070567730fc2b40cdd7418b0c4d94cf55f0a142c95ca70b5c37b8968cfb1862ce2e5b98aa072c7d1dcc771c791'
    )
  })

  it('lässt nur LUD-16-Namen zu', () => {
    expect(istGueltigerName('deswuisegn')).toBe(true)
    expect(istGueltigerName('deswüisegn')).toBe(false)
    expect(istGueltigerName('eve+label')).toBe(false)
    expect(istGueltigerName('mint')).toBe(false)
    expect(istGueltigerName('a.b-c_d')).toBe(true)
  })
})
