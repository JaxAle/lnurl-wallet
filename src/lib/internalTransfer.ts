// LUD-25's "Internal transfer" (25.md): if a payee has registered a
// cx1 (Seed & derivation) at a mint, SERVICE MAY publish it in their
// payRequest metadata as a `text/cpub` entry, `cx1<...>:<i>` (their own
// best-known next-unused index for that branch). A WALLET that already
// holds a note at that SAME SERVICE can then skip Lightning entirely:
// derive the payee's next pubkey pk_i from their cx1, and rotate, split or
// merge (Redeeming a bearer note) naming it as p1 directly, instead of
// generating a fresh secret for itself the way an ordinary mutation does.
// `i` is only ever a hint - SERVICE rejects it if some other request beat
// this one to it, and WALLET just retries at the next index. The
// recipient's pk_i is always derived on purpose 2 (Lightning Address,
// Seed & derivation) - an internal transfer is just another rail onto the
// SAME branch a real Lightning payment would land on, sharing that
// purpose's one counter rather than a WALLET's own purpose-0 notes.
import {serverOf} from './urls'
import {
  AmbiguousMintError,
  AmbiguousMutationError,
  NoteSpentError,
  ServiceError,
  classifyNoteError
} from './errors'
import {lnurlFetch} from './net'
import {canUseMintComment} from './fees'
import {
  deriveNotePubkey,
  decodeCx1,
  encodeCp1,
  isCk1,
  isPubkeyCommitment,
  NOTE_PURPOSE_LIGHTNING_ADDRESS,
  type Cx1
} from './recoverableNotes'
import {
  mergeNotesWithHash,
  splitNoteWithHash,
  generateOutputSecret,
  disclosedValue,
  fetchNoteInfoByHash,
  fetchNoteInfoByPubkey
} from './request'

export type InternalTransferHint = {cx1: Cx1; startIndex: number}

// pulls a payee's cx1 export + hinted next index out of a payRequest's
// metadata (per this section's own `["text/cpub", "cx1<...>:<i>"]` entry),
// mirroring fees.ts's parseMintFee - JSON.parse, scan for the matching
// entry type, never throw. `i` isn't validated against anything here (a
// stale or adversarial hint is harmless - see payInternalTransfer's own
// retry-on-conflict), only checked for being a well-formed non-negative
// integer.
export const parseInternalTransferHint = (
  metadata: string
): InternalTransferHint | null => {
  let entries: unknown
  try {
    entries = JSON.parse(metadata)
  } catch {
    return null
  }
  if (!Array.isArray(entries)) return null
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry[0] !== 'text/cpub') continue
    if (typeof entry[1] !== 'string') continue
    const sep = entry[1].lastIndexOf(':')
    if (sep < 0) continue
    const cx1 = decodeCx1(entry[1].slice(0, sep))
    const startIndex = Number(entry[1].slice(sep + 1))
    if (!cx1 || !Number.isInteger(startIndex) || startIndex < 0) continue
    return {cx1, startIndex}
  }
  return null
}

// „already in use“ gilt seit dem Fork-Commit 1259ff2 (classifyNoteError) als NoteSpentError — hier, beim
// Ausgabe-Index des Empfängers, heißt es weiterhin „Index belegt, nächsten nehmen“
const isIndexInUse = (err: unknown): boolean =>
  (err instanceof ServiceError || err instanceof NoteSpentError) &&
  /already in use/i.test(
    err instanceof ServiceError ? err.reason : (err as Error).message
  )

// bounded the same defensive way addresses.ts's scanForAddressNotes bounds
// its own index walk - a stale hint, or a mint that keeps reporting every
// index tried as taken, must not spin this forever
const MAX_INDEX_ATTEMPTS = 25

export type InternalTransferResult =
  | {kind: 'merge'; index: number; signature: string}
  | {
      kind: 'split'
      index: number
      signature: string
      change: string
      changeSignature?: string
    }

// burns k1s (one note, or several - same "one or many" input shape every
// mutation in this kit already takes) and credits pk_i, on the recipient's
// own branch, with `amountMsat`. When `amountMsat` equals the inputs'
// combined value this is a plain merge naming pk_i as the WHOLE output
// (a single input makes it an ordinary free rotate - SERVICE sees no
// difference, see rotateNoteWithHash/mergeNotesWithHash's own shared wire
// shape); otherwise it's a split, naming pk_i as the first output and a
// fresh wallet-held secret as change. Normal split/merge fees apply either
// way (Mint fee's for split and combine) - only a genuine single-input,
// full-value rotate is free.
export const payInternalTransfer = async (
  callback: string,
  k1s: string[],
  amountMsat: number,
  totalInputMsat: number,
  hint: InternalTransferHint
): Promise<InternalTransferResult> => {
  if (amountMsat > totalInputMsat) {
    throw new Error('Cannot pay more than the selected notes are worth.')
  }
  const domain = serverOf(callback)
  const preferPubkey = k1s.every(isCk1)
  let index = hint.startIndex
  for (let attempt = 0; attempt < MAX_INDEX_ATTEMPTS; attempt++) {
    const recipientOutput = encodeCp1(
      deriveNotePubkey(
        hint.cx1.pubkeyXOnly,
        hint.cx1.chainCode,
        NOTE_PURPOSE_LIGHTNING_ADDRESS,
        index
      )
    )
    if (amountMsat === totalInputMsat) {
      try {
        const {signature} = await mergeNotesWithHash(
          callback,
          k1s,
          recipientOutput
        )
        if (!signature)
          throw new Error('Recipient cp1 output has no certificate.')
        return {kind: 'merge', index, signature}
      } catch (err) {
        if (isIndexInUse(err)) {
          index++
          continue
        }
        throw err
      }
    }
    // the change output IS this wallet's own money - generated fresh per
    // attempt so a retried index never reuses a secret already disclosed
    // (as a hash/pubkey commitment) to a request that may yet still land
    const changeK1 = generateOutputSecret(domain, preferPubkey, 'change')
    try {
      const result = await splitNoteWithHash(
        callback,
        k1s,
        amountMsat,
        recipientOutput,
        disclosedValue(changeK1)
      )
      if (!result.signature)
        throw new Error('Recipient cp1 output has no certificate.')
      return {
        kind: 'split',
        index,
        signature: result.signature,
        change: changeK1,
        changeSignature: result.changeSignature
      }
    } catch (err) {
      if (isIndexInUse(err)) {
        index++
        continue
      }
      // the request may have landed despite the failure - unlike splitNote's
      // own equivalent catch, the recipient's output is never this wallet's
      // to lose, only the change secret is, so only that rides the error
      if (err instanceof AmbiguousMintError) {
        throw new AmbiguousMutationError((err as Error).message, [changeK1])
      }
      throw err
    }
  }
  throw new Error(
    `${domain} kept reporting every index tried as already in use - could not complete the internal transfer.`
  )
}

// ---------------------------------------------------------------------------------------------------------
// Fork (2026-12-08): neue Runde (Original v0.22, luds f3440f5/67fbf61, Conformance 0.19). Der cx1-Hinweis
// oben ist dort abgeschafft; eine registrierte Lightning-Adresse (LUD-26) erkennt man am payRequest selbst:
// er trägt das lnurlcash-Objekt der Stelle (withdrawLink), aber kein commentAllowed (das hat nur mint@).
// Überwiesen wird EIN ganzer Schein: form-POST `amount` (sein voller Wert) und `k1` an den Callback der
// Adresse; die Stelle verbrennt ihn und schreibt den Wert gebührenfrei dem nächsten freien Schlüssel des
// Empfängers gut, den der Zahlende nie erfährt. Für einen Teilbetrag oder mehrere Scheine teilt bzw. legt die
// Wallet zuerst einen eigenen frischen Schein über genau den Betrag ab und schickt dann diesen.
// Vorbild: Original src/lib/internalTransfer.ts (sendNoteInternally, payInternalTransfer, sendKept).

export type InternalTransferPayee = {
  callback: string
  withdrawLink?: string
  commentAllowed?: number
  minSendable: number
  maxSendable: number
}

const hostOf = (url: string): string =>
  serverOf(url.replace(/^lnurlw:/i, 'https:')).toLowerCase()

export const isRegisteredAddress = (payee: {
  withdrawLink?: string
  commentAllowed?: number
}): boolean =>
  !!payee.withdrawLink &&
  !canUseMintComment({commentAllowed: payee.commentAllowed})

// ob `payee` eine registrierte Adresse bei derselben Stelle ist wie der Schein unter `noteUrl` — sonst ginge
// ein Inhaber-Geheimnis an eine Stelle, die den Schein gar nicht hält
export const canPayInternally = (
  payee: Pick<InternalTransferPayee, 'withdrawLink' | 'commentAllowed'>,
  noteUrl: string
): boolean =>
  isRegisteredAddress(payee) && hostOf(payee.withdrawLink!) === hostOf(noteUrl)

const assertSendable = (payee: InternalTransferPayee, amountMsat: number) => {
  if (amountMsat < payee.minSendable || amountMsat > payee.maxSendable)
    throw new Error(
      `${amountMsat} msat is outside what that address accepts (${payee.minSendable}-${payee.maxSendable} msat).`
    )
}

const assertSameMint = (payee: InternalTransferPayee, noteUrl: string) => {
  if (!canPayInternally(payee, noteUrl))
    throw new Error(
      "That Lightning Address is not at the note's mint - pay it over Lightning instead."
    )
}

// schickt einen ganzen Schein im Wert von genau `amountMsat`. Eine Ablehnung ist die Antwort der Stelle
// (classifyNoteError: „already in use“ = schon ausgegeben); eine verlorene Antwort ist unklar.
export const sendNoteInternally = async (
  payee: InternalTransferPayee,
  noteUrl: string,
  k1: string,
  amountMsat: number
): Promise<void> => {
  assertSameMint(payee, noteUrl)
  assertSendable(payee, amountMsat)
  let body: any
  try {
    body = await lnurlFetch(new URL(payee.callback), 'POST', [
      ['amount', String(amountMsat)],
      ['k1', k1]
    ])
  } catch (err) {
    throw classifyNoteError(err as Error)
  }
  if (body?.status !== 'OK')
    throw new AmbiguousMintError(
      'The service did not confirm the transfer - the note may already be spent.'
    )
}

export type AddressTransferResult = {
  // was der Empfänger bekam: der Wert des geschickten Scheins
  paidMsat: number
  // Wechselgeld einer Teilung, ein neuer eigener Schein
  change?: string
  changeSignature?: string
}

// zahlt `amountMsat` aus `k1s` (zusammen `totalInputMsat`) an eine registrierte Adresse derselben Stelle.
// `withdrawLink` und `callback` sind die der eigenen Scheine. Jeder Fehler nach einer gelandeten Teilung oder
// Zusammenlegung trägt die neuen Geheimnisse hinaus (AmbiguousMutationError) — sie gehören dieser Wallet,
// bis eine Nachfrage etwas anderes sagt.
export const payAddressInternally = async (
  payee: InternalTransferPayee,
  withdrawLink: string,
  callback: string,
  k1s: string[],
  amountMsat: number,
  totalInputMsat: number
): Promise<AddressTransferResult> => {
  if (amountMsat > totalInputMsat)
    throw new Error('Cannot pay more than the selected notes are worth.')
  assertSameMint(payee, callback)
  assertSendable(payee, amountMsat)
  if (k1s.length === 1 && amountMsat === totalInputMsat) {
    await sendNoteInternally(payee, callback, k1s[0]!, amountMsat)
    return {paidMsat: amountMsat}
  }
  const domain = serverOf(callback)
  const preferPubkey = k1s.every(isCk1)
  const output = generateOutputSecret(domain, preferPubkey, 'output')
  if (amountMsat === totalInputMsat) {
    try {
      await mergeNotesWithHash(callback, k1s, disclosedValue(output))
    } catch (err) {
      if (err instanceof AmbiguousMintError)
        throw new AmbiguousMutationError((err as Error).message, [output])
      throw err
    }
    return sendKept(payee, withdrawLink, callback, output, [output], {})
  }
  const change = generateOutputSecret(domain, preferPubkey, 'change')
  let changeSignature: string | undefined
  try {
    const r = await splitNoteWithHash(
      callback,
      k1s,
      amountMsat,
      disclosedValue(output),
      disclosedValue(change)
    )
    changeSignature = r.changeSignature
  } catch (err) {
    if (err instanceof AmbiguousMintError)
      throw new AmbiguousMutationError((err as Error).message, [output, change])
    throw err
  }
  return sendKept(payee, withdrawLink, callback, output, [output, change], {
    change,
    ...(changeSignature === undefined ? {} : {changeSignature})
  })
}

const sendKept = async (
  payee: InternalTransferPayee,
  withdrawLink: string,
  callback: string,
  output: string,
  secrets: string[],
  extra: Omit<AddressTransferResult, 'paidMsat'>
): Promise<AddressTransferResult> => {
  try {
    const ref = disclosedValue(output)
    const info = isPubkeyCommitment(ref)
      ? await fetchNoteInfoByPubkey(withdrawLink, ref)
      : await fetchNoteInfoByHash(withdrawLink, ref)
    if (!(info.maxWithdrawable > 0)) throw new Error('The new note is empty.')
    await sendNoteInternally(payee, callback, output, info.maxWithdrawable)
    return {paidMsat: info.maxWithdrawable, ...extra}
  } catch (err) {
    throw new AmbiguousMutationError((err as Error).message, secrets)
  }
}
