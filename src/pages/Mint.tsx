import type {Component} from 'solid-js'
import {istAlteRunde, rundenUnter, rundenWort} from '../roehren/runden'
import {holeSoftware, softwareVon} from '../roehren/software'
import {
  Show,
  For,
  createSignal,
  createMemo,
  createEffect,
  onCleanup
} from 'solid-js'
import {useNavigate} from '@solidjs/router'
import {zeigeGebuehr} from '../roehren/Zaehlwerk'
import {
  IoRefreshSharp,
  IoClipboardSharp,
  IoCloseSharp,
  IoReturnDownForwardSharp,
  IoOpenSharp,
  IoGlobeSharp,
  IoTrashSharp,
  IoAddCircleSharp,
  IoLockClosedSharp,
  IoHelpCircleSharp,
  IoCopySharp,
  IoSearchSharp,
  IoAtCircleSharp
} from 'solid-icons/io'
import {MdSharpKeyboard} from 'solid-icons/md'

import {useWallet} from '../WalletContext'
import {useDevice} from '../DeviceContext'
import type {
  PayRequestInfo,
  MintAddressInfo,
  VerifyResult,
  InvoiceResult
} from '../lnurlcash'
import {
  resolveMintInput,
  fetchPayRequest,
  requestInvoice,
  fetchInvoiceVerification,
  buildNoteUrl,
  withNewK1,
  fetchNoteInfo,
  rotateNote,
  serverOf,
  serviceOriginOf,
  noteEndpointOf,
  isPreimage,
  isCk1,
  applyMintFee,
  grossUpForMintFee,
  describeMintFee,
  mintAddressUrl,
  fetchMintAddress,
  lightningAddressUsername,
  probeBurnedNote,
  sameInvoice,
  requestMintInvoice,
  requireMintComment,
  requireBoundMintQuote,
  validateBoundMintReceipt,
  AmbiguousMutationError
} from '../lnurlcash'
import {
  deviceMint,
  DeviceImportLeftBehindError,
  stageDeviceBoundMint,
  discardDeviceBoundMint,
  confirmDeviceBoundMint
} from '../deviceOrchestration'
import {
  notify,
  NotifyKind,
  msatToSats,
  satsToMsat,
  ceilMsatToSat,
  floorMsatToSat,
  copyToClipboard,
  pasteFromClipboard,
  mempoolNodeUrl,
  formatDate
} from '../helpers'
import type {TrustedMint, TrustedMintNodeInfo} from '../trustedMints'
import {
  isMintTrusted,
  getTrustedMintPubkey,
  addTrustedMint,
  removeTrustedMint,
  confirmTrustedMintRekey,
  dismissTrustedMintRekey,
  cacheTrustedMintNodeInfo,
  getTrustedMintAddress,
  mintAddressCacheInfo,
  trustedMints,
  PUBLIC_MINTS
} from '../trustedMints'
import {
  clearPendingDeviceMint,
  readPendingDeviceMint,
  savePendingDeviceMint,
  type PendingDeviceMint
} from '../pendingDeviceMint'
import {
  clearPendingMintSecret,
  nextCashAddressSecretIndex
} from '../cashSecrets'
import {
  merkeRechnung,
  scheinDerRechnung,
  setzeAufDemSchirm,
  vergissRechnung
} from '../roehren/rechnungen'
import {registeredAddresses} from '../addressRegistry'
import {
  storeableMints,
  addStoreableMint,
  removeStoreableMint
} from '../storeableLinks'
import {offlineMode} from '../offlineMode'
import Qr from '../components/Qr'
import ScanToggle from '../components/ScanToggle'
import NfcToggle from '../components/NfcToggle'
import RequireWallet from '../components/RequireWallet'
import Dialog from '../components/Dialog'
import FiatValue from '../components/FiatValue'
import AddressDialog from '../components/AddressDialog'
import RescanDialog from '../components/RescanDialog'
import Aufladen from '../roehren/Aufladen'
import {
  AusgabestelleHinzufuegen,
  AusgabestellenListe,
  StelleSeite
} from '../roehren/Ausgabestellen'

// LUD-21 auto-poll interval, in seconds - both the countdown shown on the
// button and the cadence of the automatic check
const VERIFY_POLL_SECONDS = 5

// fallback for a trusted mint with no cached username (see
// trustedMints.ts's TrustedMint.username - e.g. one only ever looked up as
// a bech32 LNURL, or trusted before this wallet learned to remember one) -
// guesses the same mint@<host> Lightning Address convention this wallet's
// own reference mint (lnurl-mint) defaults to. A reasonable quick-fill, not
// a guarantee: if a given mint uses a different username, the lookup below
// just fails normally and the holder can type the real address by hand.
const guessMintAddress = (server: string): string => `mint@${serverOf(server)}`

// the exact address a trusted mint was last reached at when one's cached,
// else the same best-effort guess selectMint has always fallen back to
const mintAddressFor = (server: string): string =>
  getTrustedMintAddress(server) || guessMintAddress(server)

// LUD-25 minting: pay a payRequest that advertises `withdrawLink` and enough
// comment capacity to bind the output to a wallet-chosen secret. This wallet
// has no Lightning node of its own, so the invoice is paid externally; its
// preimage proves settlement but never becomes the new bearer secret.
// This page also owns trusted-mint management (formerly /mints): unlike
// minting, that's plain local bookkeeping against trustedMints.ts's own
// unencrypted storage, so it stays usable without an unlocked wallet and
// without a network connection - only the minting half below is gated on
// both (see RequireWallet, and the individual offlineMode() checks on its
// own controls).
const Mint: Component<{
  aufladen?: boolean
  ansicht?: 'liste' | 'hinzufuegen' | 'stelle'
}> = props => {
  const {state, bearers, addBearer, logActivity} = useWallet()
  const {client: deviceClient} = useDevice()
  const navigate = useNavigate()

  const [mintInput, setMintInput] = createSignal('')
  // the paste field is hidden behind a keyboard icon on mobile (see
  // .paste-keyboard-btn) - desktop ignores this, CSS only hides the field
  // under the mobile breakpoint
  const [showMintKeyboard, setShowMintKeyboard] = createSignal(false)
  const [payRequest, setPayRequest] = createSignal<PayRequestInfo | null>(null)
  const [amountSats, setAmountSats] = createSignal('')
  // mint a plain bearer preimage (64-hex short-form h) instead of a
  // seed-derived key-path output - see requestMintInvoice's `plain`
  const [plainSecret, setPlainSecret] = createSignal(false)
  const [invoice, setInvoice] = createSignal<string | null>(null)
  // net note value the holder asked for, and the (possibly grossed-up, see
  // amountBreakdown) gross msat actually invoiced for it - both needed at
  // claim time: the former to catch the service crediting something other
  // than what was expected, the latter to work out the fee actually paid
  const [invoicedMsat, setInvoicedMsat] = createSignal(0)
  const [invoicedGrossMsat, setInvoicedGrossMsat] = createSignal(0)
  // The wallet-chosen k1 for the current invoice. It is null before an
  // invoice exists; current mint creation refuses rather than creating an
  // unnamed, payment-preimage-backed note.
  const [mintSecret, setMintSecret] = createSignal<string | null>(null)
  // Present only for the preferred sealed flow. Everything here is public
  // recovery metadata; the corresponding k1 never leaves the vault.
  const [deviceMintAttempt, setDeviceMintAttempt] =
    createSignal<PendingDeviceMint | null>(null)
  const [busy, setBusy] = createSignal(false)

  // set when a lookup discovers a mintPubkey for a server this wallet has
  // never seen before - the lookup pauses here until the holder trusts it
  // or cancels (see trustedMints.ts: this is the one path that asks -
  // everywhere else, holding a bearer from a mint trusts it automatically)
  const [pendingTrust, setPendingTrust] = createSignal<{
    server: string
    mintPubkey: string
    info: PayRequestInfo
    nodeInfo: MintAddressInfo | null
    username: string | null
  } | null>(null)

  // LUD-25 mint address (experimental, see lnurlcash.ts's mintAddressUrl):
  // best-effort node identity/capacity + mint limits, discovered alongside
  // the payRequest lookup below - purely informational, so a mint without
  // this endpoint just leaves it null and lookup() proceeds unaffected
  const [mintNodeInfo, setMintNodeInfo] = createSignal<MintAddressInfo | null>(
    null
  )

  // LUD-21: only present when the invoice's own callback response
  // advertised a verify URL - the whole check-automatically UI is optional
  // on that, per-mint
  const [verifyUrl, setVerifyUrl] = createSignal<string | null>(null)
  const [secondsLeft, setSecondsLeft] = createSignal(VERIFY_POLL_SECONDS)
  const [verifying, setVerifying] = createSignal(false)
  let pollTimer: ReturnType<typeof setInterval> | null = null

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }

  const checkVerify = async () => {
    const url = verifyUrl()
    if (!url || verifying()) return
    setVerifying(true)
    try {
      // Fork: höchstens 10 s — eine Nachfrage, die beim Umschalten des Flugmodus hängen bleibt, sperrte
      // sonst alle weiteren (verifying() bleibt an), die Zahlung „hing“ (Gerhard am Pixel, 2026-10-16)
      const result = await Promise.race([
        fetchInvoiceVerification(url),
        new Promise<never>((_, nein) =>
          setTimeout(() => nein(new Error('Zeit')), 10_000)
        )
      ])
      // a settled report only means this wallet's invoice was paid if it's
      // for the invoice this wallet actually requested
      const requested = invoice()
      if (result.settled && requested && !sameInvoice(result.pr, requested)) {
        stopPolling()
        notify(
          "The service's verify response is for a different invoice than requested - don't pay the shown invoice until this is checked.",
          NotifyKind.ERROR
        )
        return
      }
      if (result.settled) {
        stopPolling()
        const deviceAttempt = deviceMintAttempt()
        if (deviceAttempt) {
          // no "settled, claiming..." toast here - verifying()/busy() below
          // already put the UI into its own visible in-progress state, and
          // stacking one on top of the claim's own result toast is exactly
          // the clutter this was trimmed down from
          await claimDeviceMint(deviceAttempt, result)
          return
        }
        // The note's real k1 is the wallet-held secret, not whatever
        // settlement preimage the service discloses here.
        const secret = mintSecret()
        if (secret) {
          // Fork: scheitert das Abholen (Netz wackelt noch), weiter nachfragen statt stehen bleiben —
          // die Stelle meldet wieder „bezahlt“, und das Abholen desselben Scheins wird wiederholt
          const abgeholt = await claim(
            secret,
            invoicedMsat(),
            invoicedGrossMsat()
          )
          if (abgeholt === false) startPolling(url)
        } else {
          notify(
            'Bezahlt, aber das Geheimnis für den Schein fehlt. Diese Rechnung nicht noch einmal bezahlen.',
            NotifyKind.ERROR
          )
        }
      }
    } catch {
      // a single failed check isn't fatal - the next tick tries again
    } finally {
      setVerifying(false)
    }
  }

  const startPolling = (url: string) => {
    stopPolling()
    setVerifyUrl(url)
    setSecondsLeft(VERIFY_POLL_SECONDS)
    pollTimer = setInterval(() => {
      setSecondsLeft(s => {
        if (s <= 1) {
          checkVerify()
          return VERIFY_POLL_SECONDS
        }
        return s - 1
      })
    }, 1000)
  }

  const restoreDeviceMint = (pending: PendingDeviceMint) => {
    setDeviceMintAttempt(pending)
    setMintInput(pending.mintInput)
    setPayRequest(pending.payRequest)
    setInvoice(pending.invoice.pr)
    setInvoicedMsat(pending.amountMsat)
    setInvoicedGrossMsat(pending.grossMsat)
    setMintSecret(null)
    startPolling(pending.invoice.verify)
  }

  // A direct device-bound invoice is recoverable after a reload because its
  // public quote state was persisted before the QR was rendered. The device
  // still holds the only k1 in PENDING state.
  let restoredPendingMint = false
  createEffect(() => {
    if (restoredPendingMint) return
    restoredPendingMint = true
    const pending = readPendingDeviceMint()
    if (pending) restoreDeviceMint(pending)
  })

  // manual click: check right away, then restart the countdown so the next
  // automatic tick isn't immediately on its heels. checkVerify's own guard
  // stops a second concurrent verify, but on its own that still lets a
  // rapid double-click (or a click landing right as the automatic tick was
  // about to fire) restart the interval twice in a row - guard here too so
  // the whole "check + restart" action only happens once per click
  const manualCheck = () => {
    if (verifying()) return
    checkVerify()
    const url = verifyUrl()
    if (url) startPolling(url)
  }

  onCleanup(stopPolling)

  // Fork: die Rechnung auf diesem Bildschirm holt der Bildschirm selbst ab, nicht die Prüfwache
  createEffect(() => setzeAufDemSchirm(invoice()))
  onCleanup(() => setzeAufDemSchirm(null))

  // Fork: zurück aus der Bezahl-App (Zeus, Phoenix …) sofort nachfragen, statt auf den
  // nächsten 5-s-Takt zu warten — im Hintergrund hält der Browser den Takt an, und am Pixel
  // stand nach der Zahlung noch die Rechnung da (Gerhard, 2026-10-11)
  const beiRueckkehr = () => {
    if (!document.hidden && pollTimer) void checkVerify()
  }
  document.addEventListener('visibilitychange', beiRueckkehr)
  // Fork: Netz wieder da (Flugmodus aus) — gleich nachfragen
  window.addEventListener('online', beiRueckkehr)
  onCleanup(() => {
    document.removeEventListener('visibilitychange', beiRueckkehr)
    window.removeEventListener('online', beiRueckkehr)
  })

  const proceedWithPayRequest = (info: PayRequestInfo) => {
    setPayRequest(info)
    setInvoice(null)
    setMintSecret(null)
    setDeviceMintAttempt(null)
    stopPolling()
    setVerifyUrl(null)
  }

  // closes the combined lookup/trust/invoice dialog and drops this mint
  // attempt entirely - back to the lookup step, same as
  // proceedWithPayRequest's reset but in reverse, plus the node info/trust
  // gate that can precede it. A half-paid invoice is not lost by this: its
  // bound secret came from the persisted seed ladder and a recovery scan can
  // find the note later. The invoice-specific controls are not persisted, so
  // the holder should still keep this dialog open while paying.
  const closeMintDialog = () => {
    setMintNodeInfo(null)
    setPendingTrust(null)
    stopPolling()
    setVerifyUrl(null)
    setPayRequest(null)
    setInvoice(null)
    setMintSecret(null)
  }

  const lookup = async () => {
    const pendingMint = deviceMintAttempt() ?? readPendingDeviceMint()
    if (pendingMint) {
      restoreDeviceMint(pendingMint)
      notify(
        'Resumed the invoice already bound to your vault. Finish or verify it before starting another device mint.',
        NotifyKind.SUCCESS
      )
      return
    }
    const url = resolveMintInput(mintInput())
    if (!url) {
      notify(
        'Bitte LNURL oder Adresse einer Ausgabestelle eingeben.',
        NotifyKind.ERROR
      )
      return
    }
    setPendingTrust(null)
    setMintNodeInfo(null)
    setBusy(true)
    try {
      // best-effort mint-address discovery (see mintAddressUrl) - derived
      // straight from `url`'s own .well-known/lnurlp/{name} path, not
      // guessed from the raw input text, so it works the same whether
      // mintInput() was typed as a Lightning Address or arrived as a bech32
      // LNURL/scanned URL that resolved to the same convention. Most mints
      // won't have this experimental endpoint at all, so a failure here
      // just falls back to this wallet's own guessed payRequest URL (`url`
      // above); when it does succeed, its own payLink is the authoritative
      // place to fetch the payRequest from instead.
      const addressUrl = mintAddressUrl(url)
      let nodeInfo: MintAddressInfo | null = null
      let payUrl = url
      if (addressUrl) {
        try {
          nodeInfo = await fetchMintAddress(addressUrl)
          setMintNodeInfo(nodeInfo)
          payUrl = nodeInfo.payLink
        } catch {
          // no mint-address support here - proceed with just the guess
        }
      }
      // same .well-known/lnurlp/{name} convention mintAddressUrl looked
      // for, read off whichever payRequest URL is actually about to be
      // fetched (the mint's own payLink when mint-address discovery
      // succeeded, this wallet's own guess otherwise)
      const username = lightningAddressUsername(payUrl)

      const info = await fetchPayRequest(payUrl)
      if (!info.withdrawLink) {
        notify(
          'Diese Adresse bietet kein Aufladen von LNURLcash an (kein withdrawLink).',
          NotifyKind.ERROR
        )
        return
      }
      const server = serviceOriginOf(info.withdrawLink)
      const sameOriginNodeInfo =
        nodeInfo && serviceOriginOf(nodeInfo.callback) === server
          ? nodeInfo
          : null
      const sameOriginUsername =
        serviceOriginOf(payUrl) === server ? username : null

      // first time seeing this server's signing key - pause for a decision
      // instead of trusting it silently.  A payRequest need not repeat the
      // key, so a mint without this discovery endpoint is pinned later from
      // the mandatory withdrawRequest response.
      // Prefer the mint-address endpoint's SERVICE signing key when present.
      // It may deliberately differ from the funding node identity.
      const mintPubkey =
        sameOriginNodeInfo?.mintPubkey ||
        (serviceOriginOf(payUrl) === server ? info.mintPubkey : undefined)
      if (mintPubkey && !isMintTrusted(server)) {
        setPendingTrust({
          server,
          mintPubkey,
          info,
          nodeInfo: sameOriginNodeInfo,
          username: sameOriginUsername
        })
        return
      }
      // already trusted - still worth refreshing the cached display info
      // (Mints.tsx) with whatever this lookup just (re)discovered
      const cached = mintAddressCacheInfo(
        sameOriginNodeInfo,
        sameOriginUsername
      )
      if (mintPubkey) {
        const trust = addTrustedMint(server, mintPubkey, cached)
        if (trust === 'rekey-pending') {
          notify(
            `${server} advertises a different signing key than the one pinned. Review it below before minting a receipt-backed note.`,
            NotifyKind.ERROR
          )
          return
        }
      } else if (cached) {
        cacheTrustedMintNodeInfo(server, cached)
      }
      proceedWithPayRequest(info)
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setBusy(false)
    }
  }

  // click-to-select from either list below: fills the input and looks it
  // up immediately, same as typing it in and pressing enter - also what a
  // scanned or pasted mint address goes through
  const selectMint = (address: string) => {
    setMintInput(address)
    lookup()
  }

  const pasteMint = async () => {
    const text = await pasteFromClipboard()
    if (text === null) return
    setShowMintKeyboard(true)
    selectMint(text)
  }

  const confirmTrust = () => {
    const pending = pendingTrust()
    if (!pending) return
    addTrustedMint(
      pending.server,
      pending.mintPubkey,
      mintAddressCacheInfo(pending.nodeInfo, pending.username)
    )
    setPendingTrust(null)
    proceedWithPayRequest(pending.info)
  }

  const cancelTrust = () => {
    setPendingTrust(null)
    notify('Ausgabestelle nicht vertraut – abgebrochen.', NotifyKind.ERROR)
  }

  // what amountSats() is typed as is the note value the holder wants to end
  // up with, not the invoice amount - if the mint advertises a fee (LUD-25,
  // see mintFee on PayRequestInfo) those diverge, so the actual invoice
  // requested is grossed up to net exactly the typed amount once the fee
  // comes out. Bounds are checked against the grossed-up amount, since
  // that's what's actually invoiced. A fee's percentage cut can land the
  // gross-up on a sub-sat msat value - not reliably payable, so the invoice
  // is always requested for a whole sat, rounded up (never down, so the
  // note still nets at least what was asked for).
  const amountBreakdown = createMemo(() => {
    const info = payRequest()
    const netMsat = satsToMsat(amountSats())
    if (!info || !amountSats() || !Number.isFinite(netMsat) || netMsat <= 0) {
      return null
    }
    const grossMsat = ceilMsatToSat(
      info.mintFee ? grossUpForMintFee(netMsat, info.mintFee) : netMsat
    )
    return {netMsat, grossMsat, feeMsat: grossMsat - netMsat}
  })

  // re-derives amountBreakdown() and bounds-checks it against payRequest,
  // notifying on the way out instead of silently returning null - the
  // memo itself stays notification-free so it's also safe to read for the
  // live preview below
  const parseAmount = (
    info: PayRequestInfo
  ): {netMsat: number; grossMsat: number} | null => {
    const amount = amountBreakdown()
    if (!amount) {
      notify('Bitte einen Betrag in Sats eingeben.', NotifyKind.ERROR)
      return null
    }
    if (
      amount.grossMsat < info.minSendable ||
      amount.grossMsat > info.maxSendable
    ) {
      // the low end is left as minSendable itself, not its (slightly
      // smaller) fee-adjusted equivalent - simpler, and still a safe floor
      // to type. The high end does need the fee-adjusted figure - typing
      // maxSendable itself as a *net* target would gross up past it - and
      // is rounded down to a whole sat so it never advertises a value that
      // isn't actually reachable
      const maxNet = info.mintFee
        ? floorMsatToSat(applyMintFee(info.maxSendable, info.mintFee))
        : info.maxSendable
      notify(
        `Der Betrag muss zwischen ${msatToSats(info.minSendable)} und ${msatToSats(maxNet)} Sats liegen.`,
        NotifyKind.ERROR
      )
      return null
    }
    return amount
  }

  const getInvoice = async () => {
    const info = payRequest()
    if (!info) return
    const existing = deviceMintAttempt() ?? readPendingDeviceMint()
    if (existing) {
      restoreDeviceMint(existing)
      notify(
        'Finish the invoice already bound to your vault before creating another one.',
        NotifyKind.ERROR
      )
      return
    }
    const amount = parseAmount(info)
    if (amount === null) return
    setBusy(true)
    try {
      // Current LUD-25 minting requires the comment commitment. Refuse
      // before an invoice exists if the mint does not advertise enough
      // capacity, then generate the real secret (see lnurlcash.ts's
      // requestMintInvoice - pubkey-bound when the mint accepts it, else
      // the legacy hash-keyed one) and disclose only its public form. The
      // domain the secret is derived/indexed under is the note's actual
      // home, the withdraw endpoint - not the payRequest callback, in the
      // unlikely case a mint ever splits those across hosts. withdrawLink
      // is always present here because lookup rejects a payRequest that
      // omits it.
      requireMintComment(info)

      let result: InvoiceResult | null = null
      const client = deviceClient()
      const mintServer = serverOf(info.withdrawLink || info.callback)
      const mintPubkey = getTrustedMintPubkey(
        serviceOriginOf(info.withdrawLink || info.callback)
      )

      if (client && info.mintToHash === true && mintPubkey) {
        // The device creates and durably stores k1 first. Confirm that this
        // firmware also exposes h in list_notes: that public metadata is what
        // lets a reloaded companion match the pending receipt without export.
        const staged = await stageDeviceBoundMint(client)
        let useBrowserFallback = false
        try {
          const stagedNote = (await client.listAllNotes()).find(
            note => note.id === staged.deviceId
          )
          if (stagedNote?.h?.toLowerCase() !== staged.h) {
            useBrowserFallback = true
            throw new Error(
              'The connected vault firmware cannot recover a pending bound mint by hash.'
            )
          }

          const candidate = await requestInvoice(
            info,
            amount.grossMsat,
            staged.h
          )
          let commitment
          try {
            commitment = requireBoundMintQuote(
              candidate,
              staged.h,
              amount.grossMsat,
              info.mintFee
            )
          } catch (err) {
            // The invoice has not been rendered or paid. Throw it away and
            // request a fresh comment-bound invoice for the compatible
            // browser-secret/import-and-rotate fallback below.
            useBrowserFallback = true
            throw err
          }

          const pending: PendingDeviceMint = {
            version: 1,
            deviceId: staged.deviceId,
            h: staged.h,
            mintInput: mintInput(),
            payRequest: info,
            invoice: {...candidate, verify: candidate.verify!},
            grossMsat: amount.grossMsat,
            amountMsat: commitment.amountMsat,
            mintPubkey,
            createdAt: Date.now()
          }
          // Persist before setInvoice makes the QR visible or copyable.
          savePendingDeviceMint(pending)
          setDeviceMintAttempt(pending)
          setMintSecret(null)
          setInvoicedMsat(commitment.amountMsat)
          result = candidate
        } catch (err) {
          try {
            await discardDeviceBoundMint(client, staged.deviceId)
          } catch (discardError) {
            throw new Error(
              `${(err as Error).message} The unused staged output could not be discarded (${(discardError as Error).message}); it remains pending on the vault.`
            )
          }
          if (!useBrowserFallback) throw err
          notify(
            `${(err as Error).message} Using a recoverable browser secret and moving it onto the vault after settlement instead.`,
            NotifyKind.ERROR
          )
        }
      }

      if (!result) {
        // prefers a key-path output over a bearer one whenever the mint accepts it, with an automatic,
        // invisible fallback otherwise - see requestMintInvoice's own
        // comment for why trying this is always safe
        const minted = await requestMintInvoice(
          info,
          amount.grossMsat,
          mintServer,
          plainSecret()
        )
        result = minted.result
        setMintSecret(minted.secret)
        setDeviceMintAttempt(null)
        // Fork (2026-12-07), neue Runde: die Stelle nennt die Gutschrift vorab (lnurlcash.credit, msat) —
        // die gilt, nicht unsere Schätzung aus den Gebühren (sonst „Betrag geändert“ bei 21,77 statt 21)
        const netto = result.creditMsat ?? amount.netMsat
        setInvoicedMsat(netto)
        // Fork: offene Rechnung merken (ohne Geheimnis), damit die Prüfwache den Schein auch abholt,
        // wenn dieser Bildschirm vorher zugeht (roehren/rechnungen.ts). Nur wenn die Ableitung aus den
        // Wörtern genau das Geheimnis dieser Rechnung ergibt — sonst bleibt es beim Wiederfinden.
        if (isCk1(minted.secret) && info.withdrawLink) {
          const r = {
            pr: result.pr,
            host: mintServer,
            index: nextCashAddressSecretIndex(mintServer) - 1,
            withdrawLink: info.withdrawLink,
            netMsat: netto,
            seit: Date.now()
          }
          if (scheinDerRechnung(r)?.ck1 === minted.secret) merkeRechnung(r)
        }
      }

      setInvoice(result.pr)
      setInvoicedGrossMsat(amount.grossMsat)
      // LUD-11: this mint says its own payRequest link (what's typed into
      // mintInput, not this one-shot invoice) is meant to be reused -
      // save it for a one-click return trip next time
      if (!result.disposable) addStoreableMint(mintInput())
      if (result.verify) startPolling(result.verify)
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setBusy(false)
    }
  }

  const claimDeviceMint = async (
    pending: PendingDeviceMint,
    verification: VerifyResult
  ) => {
    try {
      const receipt = validateBoundMintReceipt(
        pending.invoice,
        verification,
        pending.h,
        pending.amountMsat,
        pending.mintPubkey,
        pending.payRequest.callback
      )
      const client = deviceClient()
      if (!client) {
        notify(
          'Payment and receipt are valid. Reconnect the same vault, then check payment again to finish the note without exporting its secret.',
          NotifyKind.ERROR
        )
        return
      }

      const staged = (await client.listAllNotes()).find(
        note => note.id === pending.deviceId
      )
      if (!staged || staged.h?.toLowerCase() !== pending.h) {
        throw new Error(
          'The connected vault does not hold the staged output named by this receipt.'
        )
      }
      if (staged.state === 'spent') {
        throw new Error('The staged vault output is already marked spent.')
      }

      // A crash after addBearer but before clearing the recovery record must
      // not create a duplicate card on retry.
      if (bearers().some(bearer => bearer.deviceId === pending.deviceId)) {
        clearPendingDeviceMint()
        setDeviceMintAttempt(null)
        navigate('/wallet')
        return
      }

      const result = await confirmDeviceBoundMint(client, {
        deviceId: pending.deviceId,
        h: pending.h,
        withdrawLink: pending.payRequest.withdrawLink!,
        amountMsat: receipt.amountMsat,
        signature: receipt.signature
      })
      await addBearer({
        url: result.url,
        callback: result.callback,
        amount: result.amountMsat,
        verified: true,
        mintPubkey: pending.mintPubkey,
        deviceId: result.deviceId,
        deviceHash: result.deviceHash
      })
      // Clear only after the encrypted bearer exists. If the tab dies before
      // here, the persisted receipt safely resumes and deduplicates above.
      clearPendingDeviceMint()
      setDeviceMintAttempt(null)
      logActivity(
        'mint',
        `Minted ${msatToSats(result.amountMsat)} sats from ${serverOf(result.url)} directly onto the vault.`
      )
      const feePaidMsat = pending.grossMsat - result.amountMsat
      notify(
        `Minted ${msatToSats(result.amountMsat)} sats directly onto the vault${feePaidMsat > 0 ? ` (${msatToSats(feePaidMsat)} sat mint fee)` : ''}. Refresh it once before its first spend to learn the mint callback.`,
        NotifyKind.SUCCESS
      )
      navigate('/wallet')
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    }
  }

  // Shared by the manual "Schein abholen" button and checkVerify's automatic
  // claim once LUD-21 verify confirms settlement - rotates unconditionally
  // right after the informational GET below, in both cases, no separate
  // confirmation step. noteSecret is always the wallet-held one from
  // getInvoice (comment protection, see the top-of-file comment);
  // expectedNetMsat/grossPaidMsat come from that same invoice request, so
  // both are always known here
  const claim = async (
    noteSecret: string,
    expectedNetMsat: number,
    grossPaidMsat: number
  ) => {
    const info = payRequest()
    if (!info?.withdrawLink) return
    if (!isPreimage(noteSecret) && !isCk1(noteSecret)) {
      notify('Das Geheimnis des Scheins ist beschädigt.', NotifyKind.ERROR)
      return
    }
    setBusy(true)
    try {
      // declare the invoiced amount (a claim - not yet confirmed) so the
      // note is self-describing even before the verifying GET below
      const declaredUrl = buildNoteUrl(
        info.withdrawLink,
        noteSecret,
        expectedNetMsat
      )
      // verify with the service - this settles a freshly paid invoice on
      // exactly this k1, and its maxWithdrawable is the authoritative value.
      // Always cross-check it against whatever was expected: SERVICE's own
      // fee math might not match this wallet's estimate (or diverge from
      // what it advertised in the first place), and the note being minted
      // is worth exactly maxWithdrawable regardless - better to say so
      // plainly than let a silent mismatch pass
      const noteInfo = await fetchNoteInfo(declaredUrl)
      if (noteInfo.maxWithdrawable !== expectedNetMsat) {
        notify(
          `Betrag geändert: erwartet ${msatToSats(expectedNetMsat)} Sats, die Ausgabestelle meldet ${msatToSats(noteInfo.maxWithdrawable)} Sats.`,
          NotifyKind.ERROR
        )
      }
      // folded into whichever success toast fires below rather than shown
      // on its own - three toasts for one claim (settled, fee paid, minted)
      // is more than this deserves
      const feePaidMsat = grossPaidMsat - noteInfo.maxWithdrawable
      const mintPubkey = noteInfo.mintPubkey

      // LUD-25: this note's own bearer secret already is a
      // signature proving key ownership - none of the legacy rotate-for-
      // a-certificate dance below applies (rotating would burn-and-
      // reissue under a fresh LEGACY secret, silently downgrading it back
      // to hash-keyed), and the hardware vault has not been migrated to
      // pubkey-based notes yet (see Vault.tsx's own warning) - so this
      // always stays browser-only, regardless of whether a device happens
      // to be connected right now.
      if (isCk1(noteSecret)) {
        const url = buildNoteUrl(
          info.withdrawLink,
          noteSecret,
          noteInfo.maxWithdrawable
        )
        await addBearer({
          url,
          callback: noteInfo.callback,
          amount: noteInfo.maxWithdrawable,
          verified: true,
          mintPubkey
        })
        logActivity(
          'mint',
          `${msatToSats(noteInfo.maxWithdrawable)} Sats aufgeladen bei ${serverOf(url)} (pub/sig).` +
            (feePaidMsat > 0
              ? ` (${msatToSats(feePaidMsat)} Sat Gebühr.)`
              : '') +
            (verifyUrl() ? ` Verify: ${verifyUrl()}.` : '')
        )
        // Fork: keine Erfolgsmeldung — das Zählwerk zählt hinauf; nur die Gebühr steht darunter
        zeigeGebuehr(Math.floor(feePaidMsat / 1000))
        const pr = invoice()
        if (pr) vergissRechnung(pr)
        navigate('/wallet')
        return true
      }

      // if a vault is connected, this note's secret is generated and held
      // there instead of in this browser - import the note secret, then
      // immediately rotate it (deviceMint), same reasoning as the
      // browser-only rotate below. A rotate that fails AFTER the import
      // already landed leaves the note CONFIRMED on the device (the failed
      // mint call burned nothing) - that case still tracks it, as an
      // unverified mirror, rather than stranding it (see the catch below)
      const client = deviceClient()
      if (client) {
        try {
          const result = await deviceMint(
            client,
            info.withdrawLink,
            noteInfo.callback,
            noteEndpointOf(info.withdrawLink),
            noteSecret,
            noteInfo.maxWithdrawable
          )
          await addBearer({
            url: result.url,
            callback: result.callback,
            amount: result.amountMsat,
            verified: true,
            mintPubkey,
            deviceId: result.deviceId,
            deviceHash: result.deviceHash
          })
          logActivity(
            'mint',
            `Minted ${msatToSats(result.amountMsat)} sats from ${serverOf(result.url)} (on device).` +
              (verifyUrl() ? ` Verify: ${verifyUrl()}.` : '')
          )
          // Fork: keine Erfolgsmeldung — das Zählwerk zählt hinauf; nur die Gebühr steht darunter
          zeigeGebuehr(Math.floor(feePaidMsat / 1000))
        } catch (err) {
          if (!(err instanceof DeviceImportLeftBehindError)) throw err
          // the imported note is still whole on the device - keep
          // tracking it locally (k1-less, unverified, at the service's own
          // reported amount); the next device refresh rotates it properly
          // under device custody and repairs the record
          await addBearer({
            url: err.imported.url,
            callback: err.imported.callback,
            amount: err.imported.amountMsat,
            verified: false,
            mintPubkey,
            deviceId: err.imported.deviceId,
            deviceHash: err.imported.deviceHash
          })
          logActivity(
            'mint',
            `Minted ${msatToSats(err.imported.amountMsat)} sats from ${serverOf(err.imported.url)} (on device), but rotating it under device custody failed (${err.message}) - tracked unverified.` +
              (verifyUrl() ? ` Verify: ${verifyUrl()}.` : '')
          )
          notify(
            `Minted ${msatToSats(err.imported.amountMsat)} sats, but moving it onto the vault didn't complete (${err.message}) - the note is tracked unverified; refresh it with the vault connected to repair.`,
            NotifyKind.ERROR
          )
        }
        navigate('/wallet')
        return
      }

      let url = withNewK1(
        declaredUrl,
        noteInfo.k1,
        noteInfo.maxWithdrawable,
        noteInfo.c
      )
      // SERVICE may already disclose this note's offline-verification
      // certificate right on this informational GET (see
      // WithdrawRequestInfo's own comment) - skip the rotate-for-a-
      // certificate dance entirely when it's already there. Only fall back
      // to it (as in the minting diagram) when SERVICE doesn't yet disclose
      // one this way.
      let rotationError: string | null = null
      if (!noteInfo.c) {
        try {
          const rotated = await rotateNote(noteInfo.callback, noteInfo.k1)
          url = withNewK1(
            declaredUrl,
            rotated.k1,
            noteInfo.maxWithdrawable,
            rotated.signature
          )
        } catch (err) {
          if (err instanceof AmbiguousMutationError) {
            // the rotate request may have landed despite the failure - the
            // fresh secret it carried is then the only copy of this note
            const outcome = await probeBurnedNote(url)
            if (outcome === 'gone') {
              // the burn landed - adopt the fresh secret as the note
              url = withNewK1(
                declaredUrl,
                err.newSecrets[0],
                noteInfo.maxWithdrawable
              )
            } else if (outcome === 'unknown') {
              // can't tell: the original note is stored below either way -
              // track the possible rotated copy alongside it
              await addBearer({
                url: withNewK1(
                  declaredUrl,
                  err.newSecrets[0],
                  noteInfo.maxWithdrawable
                ),
                callback: noteInfo.callback,
                amount: noteInfo.maxWithdrawable,
                verified: false,
                mintPubkey
              })
              rotationError = `${(err as Error).message} The rotation may still have gone through - the possible rotated copy is stored unverified alongside this one; refresh both to reconcile.`
            } else {
              rotationError = (err as Error).message
            }
          } else {
            rotationError = (err as Error).message
          }
        }
      }
      await addBearer({
        url,
        callback: noteInfo.callback,
        amount: noteInfo.maxWithdrawable,
        verified: true,
        mintPubkey
      })
      // this legacy secret is claimed (or rotated away) either way past
      // this point - no longer a still-open quote generateMintSecret's own
      // pending-secret persistence needs to protect (see cashSecrets.ts's
      // recordPendingMintSecret)
      clearPendingMintSecret(serverOf(info.withdrawLink), noteSecret)
      logActivity(
        'mint',
        `${msatToSats(noteInfo.maxWithdrawable)} Sats aufgeladen bei ${serverOf(url)}.` +
          (verifyUrl() ? ` Verify: ${verifyUrl()}.` : '')
      )
      // one toast, not two - the note was minted either way (it's in the
      // wallet now), so a failed rotate is folded into the same message
      // rather than shown as a separate, easy-to-miss-the-relation error
      if (rotationError) {
        notify(
          `${msatToSats(noteInfo.maxWithdrawable)} Sats aufgeladen, aber Erneuern ging nicht (${rotationError}) – das Geheimnis wurde übertragen, der Schein gilt als offengelegt.`,
          NotifyKind.ERROR
        )
      } else {
        // Fork: keine Erfolgsmeldung — das Zählwerk zählt hinauf; nur die Gebühr steht darunter
        zeigeGebuehr(Math.floor(feePaidMsat / 1000))
      }
      navigate('/wallet')
      return true
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
      return false
    } finally {
      setBusy(false)
    }
  }

  // ---- trusted-mint management (formerly pages/Mints.tsx) ----

  // computed straight from live bearer state rather than trusting
  // TrustedMint.locked - that flag is reconciled elsewhere (see
  // WalletContext's unlock effect) but is still a persisted, mutable field
  // several code paths touch; checking bearers() directly here means the
  // Remove button's visibility can never drift out of sync with what's
  // actually held
  const hasNotesFrom = (mintServer: string): boolean =>
    bearers().some(
      b => !b.spent && serviceOriginOf(b.url) === serviceOriginOf(mintServer)
    )

  const [manualServer, setManualServer] = createSignal('')
  const [manualPubkey, setManualPubkey] = createSignal('')
  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null)

  // "add by address" - a best-effort automated alternative to the manual
  // form below, driven by the Public mints picker and each trusted mint's
  // own Refresh button (see lnurlcash.ts's fetchMintAddress): looks up a
  // mint's mint-address discovery endpoint and trusts whatever signing key
  // it advertises there, same source this page's own mint-lookup prefers
  // for its early trust prompt. Experimental (most mints won't have it
  // yet) - a mint that doesn't still needs the manual form, with a pubkey
  // trusted from elsewhere (its own site, a friend, etc).
  const [addressBusy, setAddressBusy] = createSignal(false)
  // a looked-up mint this wallet has no entry for yet, awaiting an explicit
  // "trust this key" click before anything is pinned - the same posture as
  // this page's own mint-lookup pendingTrust card above, kept as a
  // separate signal since the two flows proceed differently afterward (this
  // one only ever trusts, it never opens a mint dialog)
  const [addressTrust, setAddressTrust] = createSignal<{
    server: string
    pubkey: string
    nodeInfo?: TrustedMintNodeInfo
  } | null>(null)
  // which trusted mint's own refresh button is currently in flight - only
  // used to put a spinner on the one card that was actually clicked;
  // addressBusy() above still gates every button in this section against a
  // second concurrent lookup, same single-flow-at-a-time rule "add by
  // address" already follows
  const [refreshingServer, setRefreshingServer] = createSignal<string | null>(
    null
  )
  // which trusted mint's own "@" button opened AddressDialog (LUD-25 Part
  // 2's cx1 registration and managing one - claim, npub, unclaim,
  // auto-check - see its own top comment) - at most one at a time, same
  // single-flow-at-a-time convention every other mint-card action here
  // follows
  const [addressDialogFor, setAddressDialogFor] = createSignal<string | null>(
    null
  )
  // which trusted mint's own "Rescan" button opened RescanDialog (LUD-25
  // recovery - see that component's own top comment for why it's a
  // separate dialog from AddressDialog rather than folded into it)
  const [rescanDialogFor, setRescanDialogFor] = createSignal<string | null>(
    null
  )

  const addByAddress = async (value: string) => {
    const url = resolveMintInput(value)
    if (!url) {
      notify(
        'Bitte LNURL, Adresse oder Domain einer Ausgabestelle eingeben.',
        NotifyKind.ERROR
      )
      return
    }
    const addressUrl = mintAddressUrl(url)
    if (!addressUrl) {
      notify(
        "This mint's address isn't at the usual .well-known/lnurlp/{name} path - nothing to look up automatically. Add it manually below instead.",
        NotifyKind.ERROR
      )
      return
    }
    setAddressBusy(true)
    try {
      const info = await fetchMintAddress(addressUrl)
      if (!info.mintPubkey) {
        notify(
          "This mint doesn't advertise a signing key at its mint-address endpoint - add it manually below with a pubkey you trust from elsewhere.",
          NotifyKind.ERROR
        )
        return
      }
      const mintServer = serviceOriginOf(url)
      const nodeInfo = mintAddressCacheInfo(info, lightningAddressUsername(url))
      // a mint with no entry yet gets an explicit confirmation showing the
      // key before anything is pinned - already-trusted mints (including
      // every Refresh button below) skip straight to the upsert
      if (!isMintTrusted(mintServer)) {
        setAddressTrust({server: mintServer, pubkey: info.mintPubkey, nodeInfo})
        return
      }
      const result = addTrustedMint(mintServer, info.mintPubkey, nodeInfo)
      if (result === 'rekey-pending') {
        notify(
          `${mintServer} advertises a different signing key than the one pinned - review it below before trusting signed notes from it.`,
          NotifyKind.ERROR
        )
      } else {
        notify(`Angaben von ${mintServer} aktualisiert.`, NotifyKind.SUCCESS)
      }
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setAddressBusy(false)
    }
  }

  const confirmAddressTrust = () => {
    const pending = addressTrust()
    if (!pending) return
    try {
      const result = addTrustedMint(
        pending.server,
        pending.pubkey,
        pending.nodeInfo
      )
      setAddressTrust(null)
      if (result === 'rekey-pending') {
        notify(
          `${pending.server} already has a different key pinned - the new one was staged for review below.`,
          NotifyKind.ERROR
        )
      } else {
        notify(`${serverOf(pending.server)} hinzugefügt.`, NotifyKind.SUCCESS)
      }
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    }
  }

  const cancelAddressTrust = () => {
    setAddressTrust(null)
    notify('Ausgabestelle nicht vertraut – abgebrochen.', NotifyKind.ERROR)
  }

  // the holder reviewed a mint's advertised new signing key (shown on its
  // card below) - these two are the ONLY paths that ever change a pinned
  // key or drop a staged candidate
  const rekey = (mintServer: string) => {
    confirmTrustedMintRekey(mintServer)
    notify(
      `Neuer Prüfschlüssel von ${serverOf(mintServer)} angenommen.`,
      NotifyKind.SUCCESS
    )
  }

  const dismissRekey = (mintServer: string) => {
    dismissTrustedMintRekey(mintServer)
    notify(
      `${serverOf(mintServer)}: der bisherige Prüfschlüssel bleibt.`,
      NotifyKind.SUCCESS
    )
  }

  // re-runs the same mint-address lookup addByAddress does, against
  // whichever address this mint was last actually reached at (its cached
  // username, same convention mintAddressFor above uses) or the "mint"
  // username default if none was ever cached - the upsert refreshes an
  // already-trusted entry's alias/color/capacity/channels/peers, and if the
  // mint now advertises a DIFFERENT pubkey it gets staged for review on its
  // card below rather than replacing the pinned one
  const refreshMint = async (mint: TrustedMint) => {
    const address =
      getTrustedMintAddress(mint.server) || `mint@${serverOf(mint.server)}`
    setRefreshingServer(mint.server)
    try {
      await addByAddress(address)
      await holeSoftware(mint.server)
    } finally {
      setRefreshingServer(null)
    }
  }

  // bulk variant of the refresh button above - runs every trusted mint's
  // own refresh one at a time, reusing the exact same call (and its
  // existing addressBusy single-flight guard), so a lone mint's own button
  // is disabled for the same reason while it runs, and each card's own
  // spinner lights up as its turn comes. The mint-bearer rescan this used
  // to have a bulk sibling for now lives per-mint inside AddressDialog (see
  // that component's own top comment) - opening each mint's dialog in turn
  // is what a "rescan every mint" pass looks like now.
  const refreshAllMints = async () => {
    for (const mint of trustedMints()) {
      await refreshMint(mint)
    }
  }

  const addManualMint = () => {
    try {
      const name = manualServer().trim()
      const result = addTrustedMint(name, manualPubkey())
      if (result === 'rekey-pending') {
        notify(
          `${name} already has a different key pinned - the new one was staged for review below.`,
          NotifyKind.ERROR
        )
        return
      }
      setManualServer('')
      setManualPubkey('')
      notify('Ausgabestelle hinzugefügt.', NotifyKind.SUCCESS)
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    }
  }

  const removeMint = (mintServer: string) => {
    try {
      removeTrustedMint(mintServer)
      setConfirmDelete(null)
      notify('Ausgabestelle entfernt.', NotifyKind.SUCCESS)
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    }
  }

  // Fork: /mint ist die ruhige Liste, /mint/hinzufuegen der Weg dazu (roehren/Ausgabestellen.tsx);
  // diese ganze Seite bleibt als Werkstatt unter /mint/werkstatt
  if (props.ansicht === 'liste')
    return (
      <AusgabestellenListe
        alleAktualisieren={refreshAllMints}
        sucht={addressBusy}
      />
    )
  // Seite einer Stelle: was früher die Karte hier trug; Adresse und Suche öffnen die Dialoge des Originals
  if (props.ansicht === 'stelle') {
    return (
      <>
        <StelleSeite
          motor={{
            annehmen: rekey,
            ablehnen: dismissRekey,
            aktualisieren: refreshMint,
            aktualisiert: refreshingServer,
            entfernen: removeMint,
            adresse: setAddressDialogFor,
            suchen: setRescanDialogFor
          }}
        />
        <Show when={addressDialogFor()}>
          {server => (
            <AddressDialog
              server={server()}
              onClose={() => setAddressDialogFor(null)}
            />
          )}
        </Show>
        <Show when={rescanDialogFor()}>
          {server => (
            <RescanDialog
              server={server()}
              onClose={() => setRescanDialogFor(null)}
            />
          )}
        </Show>
      </>
    )
  }
  if (props.ansicht === 'hinzufuegen') {
    return (
      <AusgabestelleHinzufuegen
        motor={{
          nachschlagen: addByAddress,
          frage: addressTrust,
          sucht: addressBusy,
          ja: confirmAddressTrust,
          nein: () => setAddressTrust(null),
          vonHand: (server, schluessel) => {
            setManualServer(server)
            setManualPubkey(schluessel)
            addManualMint()
          }
        }}
      />
    )
  }

  // Fork: /aufladen zeigt eigenes Bild (roehren/Aufladen.tsx), Rechnung und Abholen bleiben hier
  if (props.aufladen) {
    return (
      <Aufladen
        motor={{
          payRequest,
          invoice,
          busy,
          pruefbar: () => !!verifyUrl(),
          abholbar: () => !!mintSecret() && !verifyUrl(),
          aufteilung: amountBreakdown,
          ausgabestelle: async adresse => {
            setMintInput(adresse)
            await lookup()
          },
          betrag: sats => setAmountSats(sats > 0 ? String(sats) : ''),
          rechnung: getInvoice,
          pruefen: manualCheck,
          abholen: () => {
            const secret = mintSecret()
            if (secret) void claim(secret, invoicedMsat(), invoicedGrossMsat())
          },
          abbrechen: closeMintDialog,
          adresseFuer: mintAddressFor,
          stelle: {
            nachschlagen: addByAddress,
            frage: addressTrust,
            sucht: addressBusy,
            ja: confirmAddressTrust,
            nein: () => setAddressTrust(null)
          }
        }}
      />
    )
  }

  return (
    <div id="mint" class="page">
      <h2>Ausgabestellen</h2>
      <Show when={addressDialogFor()}>
        {server => (
          <AddressDialog
            server={server()}
            onClose={() => setAddressDialogFor(null)}
          />
        )}
      </Show>
      <Show when={rescanDialogFor()}>
        {server => (
          <RescanDialog
            server={server()}
            onClose={() => setRescanDialogFor(null)}
          />
        )}
      </Show>
      <div class="two-columns">
        <div class="two-col">
          <h4>Vertraute Ausgabestellen</h4>
          <Show when={trustedMints().length > 0}>
            <div class="btns">
              <button
                type="button"
                disabled={addressBusy() || offlineMode()}
                title={
                  offlineMode()
                    ? 'Offline mode is on'
                    : "Refresh every trusted mint's cached info, one at a time"
                }
                onClick={refreshAllMints}
              >
                <IoRefreshSharp classList={{spin: addressBusy()}} />
                &nbsp;Alle aktualisieren
              </button>
            </div>
          </Show>
          <Show
            when={trustedMints().length > 0}
            fallback={<p>Noch keine vertraute Ausgabestelle.</p>}
          >
            <div class="mint-list">
              <For each={trustedMints()}>
                {mint => {
                  // at most one registered address per mint server in
                  // practice - a device's LUD-25 registration is
                  // scoped to one seed-derived branch per server (see
                  // cashSecrets.ts's cashAddressBranch), so there's never
                  // more than one to pick between here
                  const registered = () =>
                    registeredAddresses().find(a => a.server === mint.server)
                  return (
                    <figure class="mint-card">
                      <h4>
                        <Show when={mint.nodeColor}>
                          <span
                            class="mint-color-dot"
                            style={{'background-color': mint.nodeColor!}}
                          />
                        </Show>
                        {mint.nodeAlias || serverOf(mint.server)}
                        <Show when={hasNotesFrom(mint.server)}>
                          <span
                            class="mint-trusted-badge"
                            title="Du hast einen Schein von hier."
                          >
                            <IoLockClosedSharp />
                            &nbsp;vertraut
                          </span>
                        </Show>
                      </h4>
                      {/* always shown, same prominence .mint-pubkey used to
                    give the signing key before that moved to a copy button
                    in .btns below - the URL is what's left to visually
                    anchor on here, alias or not. serverOf(), not mint.server
                    directly - the latter retains the scheme (see
                    serviceOriginOf's own comment), which reads fine as a
                    security identity but not appended after "username@" */}
                      <p class="mint-pubkey">
                        {mint.username
                          ? `${mint.username}@${serverOf(mint.server)}`
                          : serverOf(mint.server)}
                      </p>
                      <p class="mint-date">
                        <Show when={mint.nodeCapacityMsat !== undefined}>
                          Channel capacity: {msatToSats(mint.nodeCapacityMsat!)}{' '}
                          sats
                          <br />
                        </Show>
                        <Show
                          when={
                            mint.nodeNumChannels !== undefined ||
                            mint.nodeNumPeers !== undefined
                          }
                        >
                          <Show when={mint.nodeNumChannels !== undefined}>
                            {mint.nodeNumChannels} channels
                          </Show>
                          <Show
                            when={
                              mint.nodeNumChannels !== undefined &&
                              mint.nodeNumPeers !== undefined
                            }
                          >
                            &nbsp;·&nbsp;
                          </Show>
                          <Show when={mint.nodeNumPeers !== undefined}>
                            {mint.nodeNumPeers} peers
                          </Show>
                          <br />
                        </Show>
                        <Show when={mint.outstandingNotesMsat !== undefined}>
                          Outstanding notes:{' '}
                          {Math.round(
                            mint.outstandingNotesMsat! / 1000
                          ).toLocaleString()}{' '}
                          sats
                          <br />
                        </Show>
                        added {formatDate(mint.addedAt)}
                      </p>
                      {/* Fork (2026-12-08): welche Runde die Stelle spricht (roehren/runden.ts) */}
                      <p
                        classList={{
                          warning: istAlteRunde(serverOf(mint.server))
                        }}
                      >
                        Protokoll: {rundenWort(serverOf(mint.server))} —{' '}
                        {rundenUnter(serverOf(mint.server))}
                      </p>
                      <Show when={softwareVon(serverOf(mint.server))}>
                        <p>Software: {softwareVon(serverOf(mint.server))}</p>
                      </Show>
                      {/* advance warning of a planned shutdown (see
                    trustedMints.ts's TrustedMint.sunsetDate) - shown for any
                    mint this wallet holds notes from, prompting a move
                    before that day rather than only once minting/splitting
                    there actually stops */}
                      <Show when={mint.sunsetDate}>
                        {date => (
                          <p class="warning">
                            This mint plans to sunset on{' '}
                            {new Date(date()).toLocaleDateString()} - rotate,
                            transfer, or melt any notes held here before then.
                          </p>
                        )}
                      </Show>
                      {/* a pin that came from a backup or a stored note rather
                    than a live response (see TrustedMint.unconfirmed) - said
                    so plainly, since "signed" badges deliberately ignore it
                    until the mint advertises the same key online */}
                      <Show when={mint.unconfirmed}>
                        <p class="warning">
                          Restored from a backup or a stored note - not yet
                          confirmed against this mint live, so signatures are
                          not verified against it. Any refresh or mint lookup
                          that advertises the same key confirms it.
                        </p>
                      </Show>
                      {/* a staged key change (see trustedMints.ts). The pinned
                    key keeps deciding the "signed" badge until the holder
                    explicitly approves the candidate here */}
                      <Show when={mint.pendingMintPubkey}>
                        <p class="warning">
                          This mint advertises a different signing key. It is
                          not trusted yet because an unsigned response cannot
                          authorise its own replacement. Only accept it after
                          checking an announcement from the mint. Notes signed
                          under the old key stop verifying offline - refresh
                          them to re-sign under the new one:
                        </p>
                        <p class="mint-pubkey">{mint.pendingMintPubkey}</p>
                        <div class="btns">
                          <button onClick={() => rekey(mint.server)}>
                            Neuem Schlüssel vertrauen
                          </button>
                          <button onClick={() => dismissRekey(mint.server)}>
                            Bisherigen Schlüssel behalten
                          </button>
                        </div>
                      </Show>
                      {/* only meaningful with an unlocked wallet - this whole
                    section otherwise stays usable locked/offline (see the
                    top-of-file comment), but starting a mint needs the AES
                    key to store the resulting bearer - split onto its own
                    row (with labels) since it's a different .btns block,
                    rather than crammed unlabeled among the icon-only row
                    below. Rescanning (with or without a registered address
                    here) opens RescanDialog; claiming/managing an address
                    opens AddressDialog - see their own top comments for why
                    they're two separate dialogs now */}
                      <Show when={state() === 'unlocked'}>
                        <div class="btns">
                          <button
                            disabled={busy() || offlineMode()}
                            onClick={() =>
                              selectMint(mintAddressFor(mint.server))
                            }
                          >
                            Aufladen
                          </button>
                          <button
                            title="Bei dieser Ausgabestelle nach fehlenden Scheinen suchen (LUD-25)"
                            onClick={() => setRescanDialogFor(mint.server)}
                          >
                            <IoSearchSharp />
                            &nbsp;Suchen
                          </button>
                          <button
                            title={
                              registered()
                                ? `Manage ${registered()!.username}@${serverOf(mint.server)} - npub, unclaim, auto-check`
                                : 'Claim a username@mint address here (LUD-25)'
                            }
                            onClick={() => setAddressDialogFor(mint.server)}
                          >
                            <IoAtCircleSharp />
                            &nbsp;
                            {registered() ? registered()!.username : 'Address'}
                          </button>
                        </div>
                      </Show>
                      <div class="btns">
                        <button
                          class="icon-btn"
                          disabled={addressBusy() || offlineMode()}
                          title={
                            offlineMode() ? 'Offline mode is on' : 'Refresh'
                          }
                          onClick={() => refreshMint(mint)}
                        >
                          <IoRefreshSharp
                            classList={{
                              spin: refreshingServer() === mint.server
                            }}
                          />
                        </button>
                        <button
                          class="icon-btn icon-btn-gap"
                          title="Signaturschlüssel kopieren"
                          onClick={() => copyToClipboard(mint.mintPubkey)}
                        >
                          <IoCopySharp />
                        </button>
                        <a
                          class="icon-btn icon-btn-gap"
                          title="Ausgabestelle öffnen"
                          href={mint.server}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <IoGlobeSharp />
                        </a>
                        <Show when={mint.nodePubkey}>
                          {nodePubkey => (
                            <a
                              class="icon-btn icon-btn-gap"
                              title="Diese Lightning-Node auf mempool.space ansehen"
                              href={mempoolNodeUrl(nodePubkey())}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <IoOpenSharp />
                            </a>
                          )}
                        </Show>
                        <Show
                          when={
                            !hasNotesFrom(mint.server) &&
                            confirmDelete() !== mint.server
                          }
                        >
                          <button
                            class="icon-btn icon-btn-gap"
                            title="Entfernen"
                            onClick={() => setConfirmDelete(mint.server)}
                          >
                            <IoTrashSharp />
                          </button>
                        </Show>
                      </div>
                      <Show
                        when={
                          !hasNotesFrom(mint.server) &&
                          confirmDelete() === mint.server
                        }
                      >
                        <p class="warning">
                          Diese Ausgabestelle entfernen? Ihre Scheine gelten
                          dann nicht mehr als offline geprüft.
                        </p>
                        <div class="btns">
                          <button onClick={() => removeMint(mint.server)}>
                            Ja, entfernen
                          </button>
                          <button onClick={() => setConfirmDelete(null)}>
                            Abbrechen
                          </button>
                        </div>
                      </Show>
                    </figure>
                  )
                }}
              </For>
            </div>
          </Show>
        </div>
        <div class="two-col">
          <Show when={state() === 'unlocked' && storeableMints().length > 0}>
            <div class="setup-card">
              <h4>
                Deine gespeicherten Ausgabestellen
                <span
                  class="help-icon"
                  title="Diese Ausgabestellen sind zum Wiederverwenden gedacht (LUD-11) – hier gespeichert für den schnellen Weg zurück."
                >
                  <IoHelpCircleSharp />
                </span>
              </h4>
              <div class="mint-picker">
                <For each={storeableMints()}>
                  {link => (
                    <span class="mint-picker-entry">
                      <button
                        disabled={busy() || offlineMode()}
                        onClick={() => selectMint(link.address)}
                      >
                        {link.address}
                      </button>
                      <button
                        class="icon-btn"
                        title="Ausgabestelle vergessen"
                        onClick={() => removeStoreableMint(link.address)}
                      >
                        <IoTrashSharp />
                      </button>
                    </span>
                  )}
                </For>
              </div>
            </div>
          </Show>
          <div class="setup-card">
            <h4>
              Öffentliche Ausgabestellen
              <span
                class="help-icon"
                title="Eine kleine Auswahl für den Anfang – antippen, um ihren Schlüssel abzufragen und ihr zu vertrauen (oder zu aktualisieren). Die Weltkugel öffnet ihre Webseite zum Nachsehen."
              >
                <IoHelpCircleSharp />
              </span>
            </h4>
            <div class="mint-picker">
              <For each={PUBLIC_MINTS}>
                {address => {
                  const url = resolveMintInput(address)
                  const alreadyTrusted = () =>
                    !!url && isMintTrusted(serviceOriginOf(url))
                  return (
                    <Show when={url}>
                      <span class="mint-picker-entry">
                        <button
                          disabled={addressBusy() || offlineMode()}
                          title={
                            offlineMode()
                              ? 'Offline mode is on'
                              : alreadyTrusted()
                                ? "Refresh this mint's cached info"
                                : 'Look up and trust this mint'
                          }
                          onClick={() => addByAddress(address)}
                        >
                          <Show when={alreadyTrusted()}>
                            <IoLockClosedSharp />
                            &nbsp;
                          </Show>
                          {address}
                        </button>
                        <a
                          class="icon-btn"
                          title="Webseite der Ausgabestelle öffnen"
                          href={`https://${serverOf(url!)}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <IoGlobeSharp />
                        </a>
                      </span>
                    </Show>
                  )
                }}
              </For>
            </div>
          </div>
          <Show when={addressTrust()}>
            {pending => (
              <div class="setup-card">
                <h4>Dieser Ausgabestelle vertrauen?</h4>
                <p>
                  {pending().server} advertises the signing key below. It will
                  decide whether notes from this mint show the "signed" badge -
                  only trust it if you reached this address from the mint itself
                  (its own site, not a forwarded link).
                </p>
                <p class="mint-pubkey">{pending().pubkey}</p>
                <div class="btns">
                  <button onClick={confirmAddressTrust}>
                    Diesem Schlüssel vertrauen
                  </button>
                  <button onClick={cancelAddressTrust}>Abbrechen</button>
                </div>
              </div>
            )}
          </Show>
          <RequireWallet>
            <h4>Adresse einer Ausgabestelle scannen oder einfügen</h4>
            <figure class="paste-widget">
              <div class="paste-input-row">
                <ScanToggle
                  onScan={selectMint}
                  accept={v => resolveMintInput(v) !== null}
                />
                <NfcToggle
                  onScan={selectMint}
                  accept={v => resolveMintInput(v) !== null}
                />
                <button
                  type="button"
                  class="icon-btn paste-icon-btn"
                  title="Aus der Zwischenablage einfügen"
                  onClick={pasteMint}
                >
                  <IoClipboardSharp />
                </button>
                <button
                  type="button"
                  class="icon-btn paste-keyboard-btn"
                  title="Stattdessen eintippen"
                  onClick={() => setShowMintKeyboard(v => !v)}
                >
                  <MdSharpKeyboard />
                </button>
                <div
                  class="paste-input-wrapper"
                  classList={{'mobile-open': showMintKeyboard()}}
                >
                  <input
                    type="text"
                    class="paste-input"
                    placeholder="lnurl1… oder mint@beispiel.at"
                    value={mintInput()}
                    onInput={e => setMintInput(e.currentTarget.value)}
                    onKeyDown={e => e.key === 'Enter' && lookup()}
                  />
                  <Show when={mintInput() !== ''}>
                    <button
                      type="button"
                      class="icon-btn paste-clear-btn"
                      title="Leeren"
                      onClick={() => setMintInput('')}
                    >
                      <IoCloseSharp />
                    </button>
                  </Show>
                </div>
                <button
                  type="button"
                  class="icon-btn paste-confirm-btn"
                  title={offlineMode() ? 'Offline mode is on' : 'Look up mint'}
                  disabled={busy() || mintInput() === '' || offlineMode()}
                  onClick={lookup}
                >
                  <Show when={busy()} fallback={<IoReturnDownForwardSharp />}>
                    <IoRefreshSharp class="spin" />
                  </Show>
                </button>
              </div>
            </figure>
            <Show when={mintNodeInfo() || pendingTrust() || payRequest()}>
              <Dialog onClose={closeMintDialog}>
                <Show when={mintNodeInfo()}>
                  {node => (
                    <>
                      <h4>
                        <Show when={node().nodeColor}>
                          <span
                            class="mint-color-dot"
                            style={{'background-color': node().nodeColor!}}
                          />
                        </Show>
                        {node().nodeAlias || 'Mint node'}
                      </h4>
                      <p>
                        <Show when={node().nodeCapacityMsat !== undefined}>
                          Channel capacity:{' '}
                          {msatToSats(node().nodeCapacityMsat!)} sats
                          <br />
                        </Show>
                        <Show
                          when={
                            node().nodeNumChannels !== undefined ||
                            node().nodeNumPeers !== undefined
                          }
                        >
                          <Show when={node().nodeNumChannels !== undefined}>
                            {node().nodeNumChannels} channels
                          </Show>
                          <Show
                            when={
                              node().nodeNumChannels !== undefined &&
                              node().nodeNumPeers !== undefined
                            }
                          >
                            &nbsp;·&nbsp;
                          </Show>
                          <Show when={node().nodeNumPeers !== undefined}>
                            {node().nodeNumPeers} peers
                          </Show>
                          <br />
                        </Show>
                        Mint limits: {msatToSats(node().minWithdrawable)} -{' '}
                        {msatToSats(node().maxWithdrawable)} sats
                        <Show when={node().outstandingNotesMsat !== undefined}>
                          <br />
                          Outstanding notes:{' '}
                          {Math.round(
                            node().outstandingNotesMsat! / 1000
                          ).toLocaleString()}{' '}
                          sats
                        </Show>
                      </p>
                      <Show when={node().nodeUri}>
                        <p class="mint-pubkey">{node().nodeUri}</p>
                      </Show>
                      <Show when={node().sunsetDate}>
                        <p class="warning">
                          This mint plans to sunset on{' '}
                          {new Date(node().sunsetDate!).toLocaleDateString()} -
                          avoid minting new notes here, and rotate, transfer, or
                          melt any you already hold before then.
                        </p>
                      </Show>
                      <div class="btns">
                        <a
                          class="icon-btn"
                          title="Ausgabestelle öffnen"
                          href={serviceOriginOf(node().payLink)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <IoGlobeSharp />
                        </a>
                        <Show when={node().nodePubkey}>
                          <a
                            class="icon-btn icon-btn-gap"
                            title="Diese Lightning-Node auf mempool.space ansehen"
                            href={mempoolNodeUrl(node().nodePubkey!)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <IoOpenSharp />
                          </a>
                        </Show>
                      </div>
                    </>
                  )}
                </Show>
                <Show when={pendingTrust()}>
                  {pending => (
                    <>
                      <h4>Dieser Ausgabestelle vertrauen?</h4>
                      <p>
                        First time seeing a signing key from{' '}
                        <strong>{pending().server}</strong>. Vertraust du ihr,
                        gelten ihre Scheine mit diesem Schlüssel als offline
                        geprüft – das lässt sich später aufheben, solange du
                        keinen Schein von ihr hast.
                      </p>
                      <pre>{pending().mintPubkey}</pre>
                      <div class="btns">
                        <button onClick={confirmTrust}>
                          Dieser Ausgabestelle vertrauen
                        </button>
                        <button onClick={cancelTrust}>Abbrechen</button>
                        <a
                          class="icon-btn"
                          title="Ausgabestelle öffnen"
                          href={pending().server}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <IoGlobeSharp />
                        </a>
                        <Show when={pending().nodeInfo?.nodePubkey}>
                          {nodePubkey => (
                            <a
                              class="icon-btn icon-btn-gap"
                              title="Diese Lightning-Node auf mempool.space ansehen"
                              href={mempoolNodeUrl(nodePubkey())}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <IoOpenSharp />
                            </a>
                          )}
                        </Show>
                      </div>
                    </>
                  )}
                </Show>
                <Show when={payRequest()}>
                  {info => (
                    <>
                      <Show when={mintNodeInfo()?.sunsetDate}>
                        {date => (
                          <p class="warning">
                            This mint plans to sunset on{' '}
                            {new Date(date()).toLocaleDateString()} - minting a
                            new note here isn't a good idea, consider a
                            different mint instead.
                          </p>
                        )}
                      </Show>
                      <Show when={info().mintFee}>
                        {fee => (
                          <p class="warning">
                            This mint withholds a fee on minting:{' '}
                            {describeMintFee(fee())}. The note you end up
                            holding is worth less than what you pay - amounts
                            below are already adjusted for it. Melts won't have
                            any additional fees - this is only charged once, on
                            minting.
                          </p>
                        )}
                      </Show>
                      <label>
                        Note value (sats, {msatToSats(info().minSendable)} -{' '}
                        {msatToSats(
                          info().mintFee
                            ? floorMsatToSat(
                                applyMintFee(
                                  info().maxSendable,
                                  info().mintFee!
                                )
                              )
                            : info().maxSendable
                        )}
                        )
                      </label>
                      <input
                        type="number"
                        min="1"
                        placeholder="Betrag in Sats"
                        value={amountSats()}
                        onInput={e => setAmountSats(e.currentTarget.value)}
                      />
                      <Show when={amountBreakdown()}>
                        {amount => (
                          <Show when={amount().feeMsat > 0}>
                            <p class="bearer-hint">
                              Rechnung: {msatToSats(amount().grossMsat)} Sats
                              (davon {msatToSats(amount().feeMsat)} Sat Gebühr)
                              – Schein: {msatToSats(amount().netMsat)} Sats
                              <FiatValue msat={amount().netMsat} />
                            </p>
                          </Show>
                        )}
                      </Show>
                      <label
                        class="plain-secret-toggle"
                        title="Zufallsgeheimnis statt eines aus den zwölf Wörtern abgeleiteten Schlüssels – nicht mit den Wörtern wiederherstellbar"
                      >
                        <input
                          type="checkbox"
                          checked={plainSecret()}
                          onChange={e =>
                            setPlainSecret(e.currentTarget.checked)
                          }
                        />
                        &nbsp;Plain secret
                      </label>
                      <div class="btns">
                        <button
                          disabled={busy() || offlineMode()}
                          onClick={getInvoice}
                        >
                          <Show when={busy()}>
                            <IoRefreshSharp class="spin" />
                            &nbsp;
                          </Show>
                          Rechnung erstellen
                        </button>
                      </div>
                      <Show when={invoice()}>
                        <h4>
                          1. Diese Rechnung mit einer beliebigen
                          Lightning-Wallet bezahlen
                        </h4>
                        <Qr
                          value={invoice()!.toUpperCase()}
                          href={`lightning:${invoice()!.toUpperCase()}`}
                        />
                        <div class="btns">
                          <button onClick={() => copyToClipboard(invoice()!)}>
                            Rechnung kopieren
                          </button>
                          <Show when={verifyUrl()}>
                            <button
                              disabled={verifying() || offlineMode()}
                              onClick={manualCheck}
                            >
                              <Show when={verifying()}>
                                <IoRefreshSharp class="spin" />
                                &nbsp;
                              </Show>
                              {verifying()
                                ? 'Checking...'
                                : `Check payment (${secondsLeft()}s)`}
                            </button>
                          </Show>
                        </div>
                        <Show when={mintSecret()}>
                          {secret => (
                            <>
                              <label>
                                2. Diese Rechnung ist an das Geheimnis dieser
                                Wallet gebunden – nichts einzufügen. Nach dem
                                Bezahlen unten abholen
                                <Show when={verifyUrl()}>
                                  {' '}
                                  (or wait - this mint checks automatically)
                                </Show>
                                .
                              </label>
                              <div class="btns">
                                <button
                                  disabled={busy() || offlineMode()}
                                  onClick={() =>
                                    claim(
                                      secret(),
                                      invoicedMsat(),
                                      invoicedGrossMsat()
                                    )
                                  }
                                >
                                  <Show when={busy()}>
                                    <IoRefreshSharp class="spin" />
                                    &nbsp;
                                  </Show>
                                  Schein abholen
                                </button>
                              </div>
                            </>
                          )}
                        </Show>
                        <Show when={deviceMintAttempt()}>
                          {pending => (
                            <>
                              <label>
                                2. This invoice is bound directly to a secret
                                held PENDING on your vault. The browser has only
                                its hash; once paid, the mint's signed receipt
                                confirms it without exporting or rotating the
                                secret.
                              </label>
                              <div class="btns">
                                <button
                                  disabled={
                                    verifying() || busy() || offlineMode()
                                  }
                                  onClick={manualCheck}
                                >
                                  <Show when={verifying()}>
                                    <IoRefreshSharp class="spin" />
                                    &nbsp;
                                  </Show>
                                  {deviceClient()
                                    ? 'Verify and finish on vault'
                                    : 'Reconnect vault, then verify'}
                                </button>
                              </div>
                              <p class="bearer-hint">
                                Recovery output {pending().deviceId} · hash{' '}
                                {pending().h.slice(0, 12)}…
                              </p>
                            </>
                          )}
                        </Show>
                      </Show>
                    </>
                  )}
                </Show>
              </Dialog>
            </Show>
          </RequireWallet>
          <div class="setup-card">
            <h4>Ausgabestelle von Hand hinzufügen</h4>
            <label>SERVICE origin</label>
            <input
              type="text"
              placeholder="https://mint.example.com"
              value={manualServer()}
              onInput={e => setManualServer(e.currentTarget.value)}
            />
            <label>Signing key (33-byte compressed pubkey, hex)</label>
            <input
              type="text"
              placeholder="02..."
              value={manualPubkey()}
              onInput={e => setManualPubkey(e.currentTarget.value)}
            />
            <div class="btns">
              <button onClick={addManualMint}>
                <IoAddCircleSharp />
                &nbsp;Hinzufügen
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
export default Mint
