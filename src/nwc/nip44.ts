// NIP-44 v2 — Verschlüsselung der NWC-Nachrichten (Hopp verlangt sie, BETRIEB/0041).
// Genau nach https://github.com/nostr-protocol/nips/blob/master/44.md, geprüft gegen die
// offiziellen Testvektoren (nip44.vectors.json, Auszug). Rein, ohne App-Abhängigkeit —
// damit auch eine spätere native Hülle denselben Code nehmen kann.
import {chacha20} from '@noble/ciphers/chacha.js'
import {secp256k1} from '@noble/curves/secp256k1.js'
import {
  extract as hkdfExtract,
  expand as hkdfExpand
} from '@noble/hashes/hkdf.js'
import {hmac} from '@noble/hashes/hmac.js'
import {sha256} from '@noble/hashes/sha2.js'
import {
  concatBytes,
  hexToBytes,
  randomBytes,
  utf8ToBytes
} from '@noble/hashes/utils.js'
import {base64} from '@scure/base'

const SALZ = utf8ToBytes('nip44-v2')
const MIN = 1
const MAX = 65535

// gemeinsamer Schlüssel zweier Seiten: x-Koordinate von priv·pub, durch HKDF-Extract
export const gespraechsSchluessel = (
  privHex: string,
  pubHex: string
): Uint8Array => {
  const geteilt = secp256k1.getSharedSecret(
    hexToBytes(privHex),
    hexToBytes('02' + pubHex)
  )
  return hkdfExtract(sha256, geteilt.subarray(1, 33), SALZ)
}

const nachrichtenSchluessel = (schluessel: Uint8Array, nonce: Uint8Array) => {
  if (schluessel.length !== 32) throw new Error('Schlüssel muss 32 Bytes haben')
  if (nonce.length !== 32) throw new Error('Nonce muss 32 Bytes haben')
  const k = hkdfExpand(sha256, schluessel, nonce, 76)
  return {
    chacha: k.subarray(0, 32),
    nonce: k.subarray(32, 44),
    mac: k.subarray(44, 76)
  }
}

export const gepolsterteLaenge = (n: number): number => {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Länge ungültig')
  if (n <= 32) return 32
  const naechste = 1 << (Math.floor(Math.log2(n - 1)) + 1)
  const stueck = naechste <= 256 ? 32 : naechste / 8
  return stueck * (Math.floor((n - 1) / stueck) + 1)
}

const polstern = (text: string): Uint8Array => {
  const roh = utf8ToBytes(text)
  if (roh.length < MIN || roh.length > MAX)
    throw new Error('Nachricht zu kurz oder zu lang')
  const aus = new Uint8Array(2 + gepolsterteLaenge(roh.length))
  aus[0] = roh.length >> 8
  aus[1] = roh.length & 0xff
  aus.set(roh, 2)
  return aus
}

const entpolstern = (p: Uint8Array): string => {
  const n = (p[0] << 8) | p[1]
  const roh = p.subarray(2, 2 + n)
  if (
    n < MIN ||
    n > MAX ||
    roh.length !== n ||
    p.length !== 2 + gepolsterteLaenge(n)
  )
    throw new Error('invalid padding')
  return new TextDecoder().decode(roh)
}

const gleich = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]
  return d === 0
}

export const verschluessele = (
  text: string,
  schluessel: Uint8Array,
  nonce: Uint8Array = randomBytes(32)
): string => {
  const k = nachrichtenSchluessel(schluessel, nonce)
  const geheim = chacha20(k.chacha, k.nonce, polstern(text))
  const mac = hmac(sha256, k.mac, concatBytes(nonce, geheim))
  return base64.encode(concatBytes(new Uint8Array([2]), nonce, geheim, mac))
}

export const entschluessele = (
  nutzlast: string,
  schluessel: Uint8Array
): string => {
  const n = nutzlast.length
  if (n === 0 || nutzlast[0] === '#')
    throw new Error('unknown encryption version')
  if (n < 132 || n > 87472) throw new Error('invalid payload length: ' + n)
  let d: Uint8Array
  try {
    d = base64.decode(nutzlast)
  } catch {
    throw new Error('invalid base64')
  }
  const dn = d.length
  if (dn < 99 || dn > 65603) throw new Error('invalid data length: ' + dn)
  if (d[0] !== 2) throw new Error('unknown encryption version ' + d[0])
  const nonce = d.subarray(1, 33)
  const geheim = d.subarray(33, dn - 32)
  const mac = d.subarray(dn - 32)
  const k = nachrichtenSchluessel(schluessel, nonce)
  if (!gleich(hmac(sha256, k.mac, concatBytes(nonce, geheim)), mac))
    throw new Error('invalid MAC')
  return entpolstern(chacha20(k.chacha, k.nonce, geheim))
}
