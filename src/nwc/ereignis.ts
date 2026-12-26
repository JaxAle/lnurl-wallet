// Nostr-Ereignisse (NIP-01): Kennung berechnen, signieren, prüfen. Rein.
import {schnorr} from '@noble/curves/secp256k1.js'
import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex, hexToBytes, utf8ToBytes} from '@noble/hashes/utils.js'

export type Ereignis = {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig: string
}

export type Entwurf = Pick<Ereignis, 'kind' | 'tags' | 'content'> & {
  created_at?: number
}

export const pubVon = (privHex: string): string =>
  bytesToHex(schnorr.getPublicKey(hexToBytes(privHex)))

export const neuerSchluessel = (): string =>
  bytesToHex(schnorr.utils.randomSecretKey())

const kennung = (e: Omit<Ereignis, 'id' | 'sig'>): string =>
  bytesToHex(
    sha256(
      utf8ToBytes(
        JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])
      )
    )
  )

export const signiere = (entwurf: Entwurf, privHex: string): Ereignis => {
  const roh = {
    pubkey: pubVon(privHex),
    created_at: entwurf.created_at ?? Math.floor(Date.now() / 1000),
    kind: entwurf.kind,
    tags: entwurf.tags,
    content: entwurf.content
  }
  const id = kennung(roh)
  return {
    ...roh,
    id,
    sig: bytesToHex(schnorr.sign(hexToBytes(id), hexToBytes(privHex)))
  }
}

export const echt = (e: Ereignis): boolean => {
  try {
    if (!/^[0-9a-f]{64}$/.test(e.pubkey) || !/^[0-9a-f]{128}$/.test(e.sig))
      return false
    if (kennung(e) !== e.id) return false
    return schnorr.verify(
      hexToBytes(e.sig),
      hexToBytes(e.id),
      hexToBytes(e.pubkey)
    )
  } catch {
    return false
  }
}

export const tag = (
  e: Pick<Ereignis, 'tags'>,
  name: string
): string | undefined => e.tags.find(t => t[0] === name)?.[1]
