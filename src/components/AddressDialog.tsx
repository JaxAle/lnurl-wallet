import type {Component} from 'solid-js'
import {Show, createMemo, createSignal, onMount} from 'solid-js'

import Dialog from './Dialog'
import {useWallet} from '../WalletContext'
import {offlineMode} from '../offlineMode'
import {notify, NotifyKind, copyToClipboard} from '../helpers'
import {
  serverOf,
  encodeCx1,
  registerUsername,
  unregisterUsername
} from '../lnurlcash'
import {
  cashAddressBranch,
  cashAddressSecretAtIndex,
  stellenWurzelFuer
} from '../cashSecrets'
import {
  anteilKnoten,
  freierAnteil,
  gibAdresseFrei,
  istGueltigerName,
  meldeAdresseAn,
  zieheAdresseUm
} from '../lib/anteile'
import {fetchPayRequest} from '../lib/mintRequest'
import {rundeVon} from '../lib/runde'
import {decodeBolt11AmountMsat} from '../lib/bolt11'
import {runAddressScan} from '../addressRecovery'
import {setZuBezahlen} from '../roehren/rechnung'
import {useNavigate} from '@solidjs/router'
import {
  registeredAddresses,
  addRegisteredAddress,
  removeRegisteredAddress,
  setAddressAutoScan,
  type RegisteredAddress
} from '../addressRegistry'
import {isValidNpub} from '../nostrAddress'

export type AddressDialogProps = {
  server: string
  onClose: () => void
}

// LUD-25's cx1 registration (see 25.md's Seed & derivation) AND
// managing an already-claimed one - npub, unclaiming - scoped to one mint
// at a time and opened from that mint's own "@" button on the Mint page.
// Address IDENTITY only: checking for new notes, and the auto-check
// scheduler that triggers that automatically, both live in the sibling
// RescanDialog now, opened from its own button - the two used to be
// crammed into this one dialog, which made "is there anything to scan
// here" depend on whether this wallet happened to have claimed a
// username, when in truth a rescan is exactly as meaningful (and exactly
// the same seed-derived branch, see cashSecrets.ts's cashAddressBranch)
// with or without one.
const AddressDialog: Component<AddressDialogProps> = props => {
  const {state, bearers, addBearer, logActivity} = useWallet()
  const navigate = useNavigate()
  const OHNE_WOERTER =
    'Dafür braucht die Wallet ihre zwölf Wörter — stell sie zuerst wieder her.'
  // Fork (8.12.): welche Runde spricht die Stelle? Einmal ihr payRequest holen (runde.ts merkt es sich)
  const istNeu = async (): Promise<boolean> => {
    await fetchPayRequest(
      new URL('/.well-known/lnurlp/mint', props.server).toString()
    )
    return rundeVon(props.server) === 'neu'
  }
  const registered = createMemo(() =>
    registeredAddresses().find(a => a.server === props.server)
  )

  // ---- claim (no registration yet) ----
  const [username, setUsername] = createSignal('')
  const [npub, setNpub] = createSignal('')
  const [claiming, setClaiming] = createSignal(false)

  const claim = async () => {
    const name = username().trim().toLowerCase()
    if (!name) {
      notify('Gib einen Namen ein.', NotifyKind.ERROR)
      return
    }
    const npubValue = npub().trim()
    if (npubValue && !isValidNpub(npubValue)) {
      notify('Das ist kein gültiger npub.', NotifyKind.ERROR)
      return
    }
    if (!istGueltigerName(name)) {
      notify(
        'Nur Kleinbuchstaben a–z, Ziffern, „-“, „_“ und „.“ — keine Umlaute, nicht „mint“.',
        NotifyKind.ERROR
      )
      return
    }
    setClaiming(true)
    try {
      if (await istNeu()) {
        // neue Runde: frischer Anteil, Nachweis mit dessen Schlüssel, ggf. Gebühr per Rechnung
        const wurzel = stellenWurzelFuer(props.server)
        if (!wurzel) {
          notify(OHNE_WOERTER, NotifyKind.ERROR)
          return
        }
        const n = await freierAnteil(props.server, wurzel)
        const {pr} = await meldeAdresseAn(
          props.server,
          name,
          anteilKnoten(wurzel, n),
          npubValue || undefined
        )
        addRegisteredAddress(props.server, name, npubValue || undefined, {
          anteil: n,
          gebuehrOffen: pr
        })
        // Eingänge holt sonst niemand ab: alle 15 Minuten nachsehen, solange die Wallet offen ist
        setAddressAutoScan(props.server, name, 15)
        notify(
          pr
            ? `${name}@${serverOf(props.server)} ist vorgemerkt — es fehlt nur noch die Gebühr.`
            : `${name}@${serverOf(props.server)} gehört jetzt dir.`,
          NotifyKind.SUCCESS
        )
        return
      }
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
      return
    } finally {
      setClaiming(false)
    }
    // alte Runde (z. B. lnurl.21linz.at):
    // cashAddressBranch/cashAddressSecretAtIndex derive under the bare
    // host (serverOf), never props.server's own full origin directly - see
    // src/lib/urls.ts's serverOf for why a seed-derived branch must not
    // fragment across schemes/ports the way a signing-key pin legitimately
    // does
    const branch = cashAddressBranch(serverOf(props.server))
    // this branch's own index-0 note secret - required as this request's
    // ownership proof (see lib/signature.ts's signAddressProof), even for
    // a fresh claim: SERVICE only checks it against whatever's already on
    // file, so it's harmless to always send
    const proofKey = cashAddressSecretAtIndex(serverOf(props.server), 0)
    if (!branch || !proofKey) {
      notify(
        'Dafür braucht die Wallet ihre zwölf Wörter — stell sie zuerst wieder her.',
        NotifyKind.ERROR
      )
      return
    }
    setClaiming(true)
    try {
      const cx1 = encodeCx1(branch.pubkeyXOnly, branch.chainCode)
      await registerUsername(
        props.server,
        name,
        cx1,
        proofKey,
        npubValue || undefined
      )
      addRegisteredAddress(props.server, name, npubValue || undefined)
      notify(
        `${name}@${serverOf(props.server)} gehört jetzt dir.`,
        NotifyKind.SUCCESS
      )
      // stays open - registered() flips truthy now, so this same dialog
      // re-renders straight into the manage view below instead of closing
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setClaiming(false)
    }
  }

  // ---- manage (already registered) ----
  const [busy, setBusy] = createSignal(false)
  const [confirmUnclaim, setConfirmUnclaim] = createSignal(false)

  const unclaim = async (addr: RegisteredAddress) => {
    if (addr.anteil !== undefined) {
      const wurzel = stellenWurzelFuer(addr.server)
      if (!wurzel) {
        notify(OHNE_WOERTER, NotifyKind.ERROR)
        return
      }
      setBusy(true)
      try {
        // erst abholen, was schon angekommen ist — danach sucht niemand mehr auf diesem Anteil
        await runAddressScan(
          addr.server,
          addr.username,
          bearers(),
          {addBearer, logActivity},
          {startIndex: 0}
        )
        if (!addr.gebuehrOffen)
          await gibAdresseFrei(
            addr.server,
            addr.username,
            anteilKnoten(wurzel, addr.anteil)
          )
        removeRegisteredAddress(addr.server, addr.username)
        setConfirmUnclaim(false)
        notify(
          `${addr.username}@${serverOf(addr.server)} ist freigegeben.`,
          NotifyKind.SUCCESS
        )
        props.onClose()
      } catch (err) {
        notify((err as Error).message, NotifyKind.ERROR)
      } finally {
        setBusy(false)
      }
      return
    }
    const proofKey = cashAddressSecretAtIndex(serverOf(addr.server), 0)
    if (!proofKey) {
      notify(
        'Dafür braucht die Wallet ihre zwölf Wörter — stell sie zuerst wieder her.',
        NotifyKind.ERROR
      )
      return
    }
    setBusy(true)
    try {
      await unregisterUsername(addr.server, addr.username, proofKey)
      removeRegisteredAddress(addr.server, addr.username)
      setConfirmUnclaim(false)
      notify(
        `${addr.username}@${serverOf(addr.server)} ist freigegeben.`,
        NotifyKind.SUCCESS
      )
      props.onClose()
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setBusy(false)
    }
  }

  // ---- neue Runde: offene Gebühr ----
  // Ein wiederholtes Anmelden ist eine Wiederholung: solange die Gebühr offen ist, kommt dieselbe Rechnung,
  // danach OK ohne Rechnung — so erfährt die Wallet, dass die Adresse gilt.
  const gebuehrPruefen = async (addr: RegisteredAddress, leise = false) => {
    const wurzel = stellenWurzelFuer(addr.server)
    if (!wurzel || addr.anteil === undefined) return
    setBusy(true)
    try {
      const {pr} = await meldeAdresseAn(
        addr.server,
        addr.username,
        anteilKnoten(wurzel, addr.anteil),
        addr.npub
      )
      if (pr) {
        if (!leise)
          notify('Die Gebühr ist noch nicht angekommen.', NotifyKind.ERROR)
        return
      }
      addRegisteredAddress(addr.server, addr.username, addr.npub, {
        anteil: addr.anteil
      })
      notify(
        `${addr.username}@${serverOf(addr.server)} gehört jetzt dir.`,
        NotifyKind.SUCCESS
      )
    } catch (err) {
      if (!leise) notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setBusy(false)
    }
  }
  // beim Öffnen einmal still nachsehen, ob die Gebühr inzwischen bezahlt ist
  onMount(() => {
    const a = registered()
    if (a?.gebuehrOffen) void gebuehrPruefen(a, true)
  })
  const gebuehrBezahlen = (pr: string) => {
    setZuBezahlen(pr)
    props.onClose()
    navigate('/bezahlen')
  }
  const gebuehrSats = (pr: string) => {
    const m = decodeBolt11AmountMsat(pr)
    return m === null ? '?' : (m / 1000).toLocaleString('de-DE')
  }

  // Eingänge an die Adresse jetzt abholen (sonst alle 15 Minuten von selbst, AddressAutoScanner)
  const abholen = async (addr: RegisteredAddress) => {
    setBusy(true)
    try {
      const r = await runAddressScan(
        addr.server,
        addr.username,
        bearers(),
        {addBearer, logActivity},
        {startIndex: addr.nextScanIndex ?? 0}
      )
      if (r.error) notify(r.error, NotifyKind.ERROR)
      else if (r.recovered.length === 0)
        notify('Nichts Neues angekommen.', NotifyKind.SUCCESS)
      else
        notify(
          `${r.recovered.length} ${r.recovered.length === 1 ? 'Schein' : 'Scheine'} abgeholt, zusammen ${(
            r.recovered.reduce((s, n) => s + n.amount, 0) / 1000
          ).toLocaleString('de-DE')} Sats.`,
          NotifyKind.SUCCESS
        )
    } finally {
      setBusy(false)
    }
  }

  // ---- neue Runde: Nostr nachträglich verknüpfen (Umzug auf einen frischen Anteil, ohne Gebühr) ----
  const [neuerNpub, setNeuerNpub] = createSignal('')
  const verknuepfen = async (addr: RegisteredAddress) => {
    const wert = neuerNpub().trim()
    if (!isValidNpub(wert)) {
      notify('Das ist kein gültiger npub.', NotifyKind.ERROR)
      return
    }
    const wurzel = stellenWurzelFuer(addr.server)
    if (!wurzel || addr.anteil === undefined) {
      notify(OHNE_WOERTER, NotifyKind.ERROR)
      return
    }
    setBusy(true)
    try {
      // erst abholen, was auf dem alten Anteil liegt — gesucht wird danach nur noch auf dem neuen
      await runAddressScan(
        addr.server,
        addr.username,
        bearers(),
        {addBearer, logActivity},
        {startIndex: 0}
      )
      const n = await freierAnteil(addr.server, wurzel, addr.anteil + 1)
      await zieheAdresseUm(
        addr.server,
        addr.username,
        anteilKnoten(wurzel, addr.anteil),
        anteilKnoten(wurzel, n),
        wert
      )
      addRegisteredAddress(addr.server, addr.username, wert, {anteil: n})
      setNeuerNpub('')
      notify('Mit Nostr verknüpft.', NotifyKind.SUCCESS)
    } catch (err) {
      notify((err as Error).message, NotifyKind.ERROR)
    } finally {
      setBusy(false)
    }
  }

  // Röhren-Bild statt des Original-Formulars (Steve, 2026-10-24): ein Feld, darunter die fertige Adresse
  // groß; angelegt steht sie groß da, mit Kopieren. Logik oben unverändert.
  const stelle = () => serverOf(props.server)
  const name = () => username().trim().toLowerCase()
  const nameFalsch = () => !!name() && !istGueltigerName(name())

  return (
    <Dialog onClose={props.onClose}>
      <div class="rz-blatt rz-schein-blatt rz-umziehen rz-adresse-blatt">
        <Show
          when={registered()}
          fallback={
            <>
              <h3>Deine Adresse bei {stelle()}</h3>
              <label class="rz-feldname" for="ad-name">
                Name
              </label>
              <input
                id="ad-name"
                class="rz-feld"
                type="text"
                placeholder="gerhard"
                autocomplete="off"
                autocapitalize="off"
                spellcheck={false}
                value={username()}
                onInput={e => setUsername(e.currentTarget.value)}
                onKeyDown={e => e.key === 'Enter' && void claim()}
              />
              <p class="rz-adresse-gross" classList={{leer: !name()}}>
                {name() || 'name'}@{stelle()}
              </p>
              <Show when={nameFalsch()}>
                <p class="rz-pruef-warnung">
                  Nur Kleinbuchstaben a–z, Ziffern, „-“, „_“ und „.“ — keine
                  Umlaute.
                </p>
              </Show>
              <p class="rz-hinweis">
                Wer zuerst kommt, bekommt den Namen. Wer an diese Adresse zahlt,
                zahlt in diese Wallet — einlösen kann nur sie.
              </p>
              <details class="rz-erweitert">
                <summary>Mit Nostr verknüpfen (freiwillig)</summary>
                <input
                  class="rz-feld"
                  type="text"
                  placeholder="npub1…"
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  value={npub()}
                  onInput={e => setNpub(e.currentTarget.value)}
                />
                <p class="rz-hinweis">
                  Dann gilt die Adresse auch als Nostr-Name (NIP-05) für diesen
                  Schlüssel — jeder kann ihn darüber nachschlagen.
                </p>
              </details>
              <button
                type="button"
                class="rz-knopf an rz-weiter"
                disabled={
                  claiming() ||
                  offlineMode() ||
                  state() !== 'unlocked' ||
                  !name() ||
                  nameFalsch()
                }
                onClick={() => void claim()}
              >
                <span class="lbl">
                  {claiming() ? 'Einen Moment …' : 'Adresse anlegen'}
                </span>
              </button>
            </>
          }
        >
          {addr => (
            <>
              <h3>Deine Adresse</h3>
              <p class="rz-adresse-gross">
                {addr().username}@{serverOf(addr().server)}
              </p>
              <p class="rz-hinweis rz-mitte">
                Angelegt am{' '}
                {new Date(addr().registeredAt).toLocaleDateString('de-AT')}
              </p>
              <Show when={addr().gebuehrOffen}>
                {pr => (
                  <>
                    <p class="rz-pruef-warnung">
                      Noch nicht gültig: {stelle()} verlangt {gebuehrSats(pr())}{' '}
                      Sats Gebühr. Erst wenn sie bezahlt ist, kommt Geld an.
                    </p>
                    <button
                      type="button"
                      class="rz-knopf an rz-weiter"
                      disabled={busy()}
                      onClick={() => gebuehrBezahlen(pr())}
                    >
                      <span class="lbl">Gebühr bezahlen</span>
                    </button>
                    <button
                      type="button"
                      class="rz-leise rz-block rz-mitte"
                      onClick={() => void copyToClipboard(pr())}
                    >
                      Rechnung kopieren (andere Wallet)
                    </button>
                    <button
                      type="button"
                      class="rz-leise rz-block rz-mitte"
                      disabled={busy()}
                      onClick={() => void gebuehrPruefen(addr())}
                    >
                      {busy() ? 'Fragt nach …' : 'Bezahlt? Nachsehen'}
                    </button>
                  </>
                )}
              </Show>
              <button
                type="button"
                class="rz-knopf an rz-weiter"
                onClick={() =>
                  void copyToClipboard(
                    `${addr().username}@${serverOf(addr().server)}`
                  )
                }
              >
                <span class="lbl">Adresse kopieren</span>
              </button>
              <Show when={!addr().gebuehrOffen}>
                <button
                  type="button"
                  class="rz-leise rz-block rz-mitte"
                  disabled={busy()}
                  onClick={() => void abholen(addr())}
                >
                  {busy() ? 'Sieht nach …' : 'Eingänge jetzt abholen'}
                </button>
              </Show>
              <Show
                when={
                  addr().anteil !== undefined &&
                  !addr().gebuehrOffen &&
                  !addr().npub
                }
              >
                <details class="rz-erweitert">
                  <summary>Mit Nostr verknüpfen</summary>
                  <input
                    class="rz-feld"
                    type="text"
                    placeholder="npub1…"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck={false}
                    value={neuerNpub()}
                    onInput={e => setNeuerNpub(e.currentTarget.value)}
                  />
                  <p class="rz-hinweis">
                    Die Adresse zieht dafür auf einen neuen Schlüssel um, ohne
                    Gebühr; was schon angekommen ist, holt die Wallet vorher ab.
                  </p>
                  <button
                    type="button"
                    class="rz-knopf rz-weiter"
                    disabled={busy() || !neuerNpub().trim()}
                    onClick={() => void verknuepfen(addr())}
                  >
                    <span class="lbl">
                      {busy() ? 'Einen Moment …' : 'Verknüpfen'}
                    </span>
                  </button>
                </details>
              </Show>
              <Show when={addr().npub}>
                {npubValue => (
                  <button
                    type="button"
                    class="rz-leise rz-block rz-mitte"
                    onClick={() => void copyToClipboard(npubValue())}
                  >
                    Verknüpfter Nostr-Schlüssel kopieren
                  </button>
                )}
              </Show>
              <Show
                when={confirmUnclaim()}
                fallback={
                  <button
                    type="button"
                    class="rz-leise rz-block rz-mitte"
                    disabled={busy()}
                    onClick={() => setConfirmUnclaim(true)}
                  >
                    Adresse freigeben
                  </button>
                }
              >
                <p class="rz-hinweis">
                  Danach kann jeder den Namen sofort für sich anlegen — du
                  bekommst ihn nur zurück, wenn du schneller bist.
                </p>
                <button
                  type="button"
                  class="rz-knopf rz-weiter"
                  disabled={busy()}
                  onClick={() => void unclaim(addr())}
                >
                  <span class="lbl">
                    {busy() ? 'Einen Moment …' : 'Freigeben'}
                  </span>
                </button>
                <button
                  type="button"
                  class="rz-leise rz-block rz-mitte"
                  disabled={busy()}
                  onClick={() => setConfirmUnclaim(false)}
                >
                  Behalten
                </button>
              </Show>
            </>
          )}
        </Show>
      </div>
    </Dialog>
  )
}
export default AddressDialog
