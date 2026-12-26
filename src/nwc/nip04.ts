// NIP-04 — die alte NWC-Verschlüsselung (AES-256-CBC mit der x-Koordinate als Schlüssel). Nur weil manche
// Zap-Programme noch nichts anderes können; angeboten wird zuerst NIP-44.
import {cbc} from '@noble/ciphers/aes.js'
import {secp256k1} from '@noble/curves/secp256k1.js'
import {hexToBytes, randomBytes, utf8ToBytes} from '@noble/hashes/utils.js'
import {base64} from '@scure/base'

const schluessel = (privHex: string, pubHex: string): Uint8Array =>
  secp256k1
    .getSharedSecret(hexToBytes(privHex), hexToBytes('02' + pubHex))
    .subarray(1, 33)

export const verschluessele04 = (
  text: string,
  privHex: string,
  pubHex: string,
  iv: Uint8Array = randomBytes(16)
): string =>
  `${base64.encode(cbc(schluessel(privHex, pubHex), iv).encrypt(utf8ToBytes(text)))}?iv=${base64.encode(iv)}`

export const entschluessele04 = (
  inhalt: string,
  privHex: string,
  pubHex: string
): string => {
  const [daten, ivTeil] = inhalt.split('?iv=')
  if (!daten || !ivTeil) throw new Error('NIP-04: kein ?iv=')
  const iv = base64.decode(ivTeil)
  if (iv.length !== 16) throw new Error('NIP-04: iv muss 16 Bytes haben')
  return new TextDecoder().decode(
    cbc(schluessel(privHex, pubHex), iv).decrypt(base64.decode(daten))
  )
}
