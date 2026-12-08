// Fork (2026-12-08): Lightning-Adressen der neuen Runde (LUD-26, luds a6c4652/139c239/67fbf61; Original v0.22,
// Conformance 0.19). Vorbild: Original src/lib/branchDerivation.ts (deriveServiceRoot, deriveShareNode,
// shareCx1), recoverableNotes.ts (encodeCx1, deriveNotePubkey), signature.ts (signAddressProof) und
// addresses.ts (registerUsername, updateUsername, unregisterUsername, checkCx1).
//
//   S            = m/139'/d1/d2/d3/d4      Wurzel je Stelle (Domain = Hostname klein, ohne Port)
//   S/a'/2/n'    Anteil n, als cx1 = bech32m(chaincode || P komprimiert), 65 Bytes
//   S/a'/2/n'/i  Schein i des Anteils — die Stelle leitet ihn per BIP-32 CKDpub selbst ab und schreibt dort gut
//
// Jede Adresse bekommt einen frischen Anteil: eine Stelle nimmt einen Anteil nie zweimal an („cx1 already
// used“), auch nicht nach dem Freigeben. Die alte Runde (cx1 = x(P) || chaincode, 64 Bytes, Nachweis über
// sha256) bleibt in addresses.ts für Stellen wie lnurl.21linz.at.
import {HDKey, HARDENED_OFFSET} from '@scure/bip32'
import {schnorr} from '@noble/curves/secp256k1.js'
import {bech32m} from '@scure/base'
import {bytesToHex, utf8ToBytes} from '@noble/hashes/utils.js'
import {deriveDomainBranchNode} from './branchDerivation'
import {spendDomainOf} from './spend'
import {fetchJson, lnurlFetch} from './net'
import {ServiceError} from './errors'

export type Anteil = {chainCode: Uint8Array; pubkey: Uint8Array}

const CHAIN_SHARE = 2

export const stellenDomain = (value: string): string => spendDomainOf(value)

export const stellenWurzel = (cashRoot: HDKey, server: string): HDKey =>
  deriveDomainBranchNode(cashRoot, stellenDomain(server))

const unterHart = (v: number, was: string): number => {
  if (!Number.isInteger(v) || v < 0 || v >= HARDENED_OFFSET)
    throw new Error(`${was} ${v} is not below 2^31.`)
  return v
}

export const anteilKnoten = (wurzel: HDKey, anteil: number, konto = 0): HDKey =>
  wurzel
    .deriveChild(unterHart(konto, 'An account') + HARDENED_OFFSET)
    .deriveChild(CHAIN_SHARE)
    .deriveChild(unterHart(anteil, 'A share') + HARDENED_OFFSET)

export const anteilVon = (knoten: HDKey): Anteil => {
  if (!knoten.publicKey || !knoten.chainCode)
    throw new Error('A share node has no public key.')
  return {chainCode: knoten.chainCode, pubkey: knoten.publicKey}
}

export const encodeAnteilCx1 = (a: Anteil): string =>
  bech32m.encode(
    'cx',
    bech32m.toWords(new Uint8Array([...a.chainCode, ...a.pubkey])),
    false
  )

export const decodeAnteilCx1 = (value: string): Anteil | null => {
  try {
    const {prefix, words} = bech32m.decode(
      value.trim().toLowerCase() as `${string}1${string}`,
      false
    )
    if (prefix !== 'cx') return null
    const bytes = bech32m.fromWords(words)
    if (bytes.length !== 65 || (bytes[32] !== 2 && bytes[32] !== 3)) return null
    return {chainCode: bytes.slice(0, 32), pubkey: bytes.slice(32)}
  } catch {
    return null
  }
}

// Q (x-only) von Schein i eines Anteils — das, was die Stelle gutschreibt
export const anteilScheinQ = (a: Anteil, i: number): Uint8Array =>
  new HDKey({publicKey: a.pubkey, chainCode: a.chainCode})
    .deriveChild(unterHart(i, 'A note index'))
    .publicKey!.slice(1)

// der geheime Schlüssel von Schein i — BIP-340 gleicht eine ungerade y-Parität beim Unterschreiben selbst aus
export const anteilScheinGeheimnis = (knoten: HDKey, i: number): Uint8Array => {
  const k = knoten.deriveChild(unterHart(i, 'A note index')).privateKey
  if (!k) throw new Error('Could not derive the note key.')
  return k
}

export type NachweisArt = 'register' | 'update' | 'unregister'

export const nachweisText = (
  art: NachweisArt,
  server: string,
  name: string,
  cx1?: string
): string => {
  const at = `${stellenDomain(server)}:${name.trim().toLowerCase()}`
  if (art === 'unregister') return at
  if (!cx1) throw new Error(`A ${art} proof binds the cx1 it puts on file.`)
  return `${at}:${cx1.trim().toLowerCase()}`
}

export const unterschreibeNachweis = (
  anteilGeheimnis: Uint8Array,
  art: NachweisArt,
  server: string,
  name: string,
  cx1?: string
): string =>
  bytesToHex(
    schnorr.sign(
      schnorr.utils.taggedHash(
        `LNURLcash/${art}`,
        utf8ToBytes(nachweisText(art, server, name, cx1))
      ),
      anteilGeheimnis,
      new Uint8Array(32)
    )
  )

// LUD-16-Zeichen; `mint` und `_` sind das payRequest der Stelle selbst
export const NAME_MUSTER = /^[a-z0-9\-_.]+$/
export const istGueltigerName = (name: string): boolean => {
  const n = name.trim().toLowerCase()
  return NAME_MUSTER.test(n) && n !== 'mint' && n !== '_'
}

const adresseUrl = (server: string, name: string): URL =>
  new URL(
    `/.well-known/lnurlp/${encodeURIComponent(name.trim().toLowerCase())}`,
    server
  )

const bestaetigt = (body: any, was: string): void => {
  if (body?.status !== 'OK')
    throw new Error(`SERVICE did not confirm the ${was}.`)
}

// Anmelden. Verlangt die Stelle eine Gebühr, kommt eine Rechnung `pr` zurück — erst wenn sie bezahlt ist, gilt
// die Adresse. Ein wiederholter POST ist eine Wiederholung: dieselbe pr, solange offen, danach OK ohne pr.
export const meldeAdresseAn = async (
  server: string,
  name: string,
  knoten: HDKey,
  npub?: string
): Promise<{pr?: string}> => {
  if (!istGueltigerName(name))
    throw new Error(
      'Ein Name besteht nur aus Kleinbuchstaben a–z, Ziffern, „-“, „_“ und „.“ (keine Umlaute), und nicht „mint“.'
    )
  const cx1 = encodeAnteilCx1(anteilVon(knoten))
  const form: Record<string, string> = {
    cx1,
    sig: unterschreibeNachweis(
      knoten.privateKey!,
      'register',
      server,
      name,
      cx1
    )
  }
  if (npub) form.npub = npub
  const body = await lnurlFetch(adresseUrl(server, name), 'POST', form)
  bestaetigt(body, 'registration')
  return typeof body.pr === 'string' ? {pr: body.pr} : {}
}

// Umziehen auf einen neuen Anteil (PUT), ohne den Namen freizugeben — so kommt nachträglich ein npub dazu.
// Gutschriften auf dem alten Anteil bleiben dort.
export const zieheAdresseUm = async (
  server: string,
  name: string,
  jetzt: HDKey,
  neu: HDKey,
  npub?: string
): Promise<void> => {
  const cx1 = encodeAnteilCx1(anteilVon(neu))
  const body = await lnurlFetch(adresseUrl(server, name), 'PUT', {
    ...(npub ? {npub} : {}),
    cx1,
    sig: unterschreibeNachweis(jetzt.privateKey!, 'update', server, name, cx1),
    newsig: unterschreibeNachweis(
      neu.privateKey!,
      'register',
      server,
      name,
      cx1
    )
  })
  bestaetigt(body, 'update')
}

export const gibAdresseFrei = async (
  server: string,
  name: string,
  knoten: HDKey
): Promise<void> => {
  const body = await lnurlFetch(adresseUrl(server, name), 'DELETE', {
    sig: unterschreibeNachweis(knoten.privateKey!, 'unregister', server, name)
  })
  bestaetigt(body, 'unregistration')
}

export type AnteilStand =
  {stand: 'angemeldet'; name: string} | {stand: 'verbraucht'} | {stand: 'frei'}

// `mint@?cx1=` (luds edaecdf): unter welchem Namen ein Anteil liegt, ob er schon einmal angenommen wurde, oder frei
export const fragAnteil = async (
  server: string,
  a: Anteil
): Promise<AnteilStand> => {
  const url = new URL('/.well-known/lnurlp/mint', server)
  url.searchParams.set('cx1', encodeAnteilCx1(a))
  const {status, body} = await fetchJson(url)
  if (status === 404) return {stand: 'frei'}
  if (body?.status === 'ERROR') {
    const grund = typeof body.reason === 'string' ? body.reason.trim() : ''
    if (grund === 'cx1 already used') return {stand: 'verbraucht'}
    if (grund === 'unknown cx1') return {stand: 'frei'}
    throw new ServiceError(grund)
  }
  if (body?.status === 'OK' && typeof body.username === 'string')
    return {stand: 'angemeldet', name: body.username}
  if (body?.tag === 'payRequest') return {stand: 'frei'}
  throw new Error('SERVICE answered the cx1 check unexpectedly.')
}

// der erste Anteil ab `ab`, den die Stelle noch nie gesehen hat
export const freierAnteil = async (
  server: string,
  wurzel: HDKey,
  ab = 0
): Promise<number> => {
  for (let n = ab; n < ab + 100; n++) {
    const s = await fragAnteil(server, anteilVon(anteilKnoten(wurzel, n)))
    if (s.stand === 'frei') return n
  }
  throw new Error('No unused share found in the first 100.')
}
