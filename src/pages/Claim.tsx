import type {Component} from 'solid-js'
import {Show, createMemo} from 'solid-js'
import {A, useNavigate, useSearchParams} from '@solidjs/router'

import RequireWallet from '../components/RequireWallet'
import {claimLinkToNoteInput} from '../claimLink'
import {noteDeclaredAmount, resolveNoteInput, serverOf} from '../lnurlcash'
import {setEingang} from '../roehren/uebergabe'
import '../roehren/roehren.css'

// Where a vault's handoff QR lands (lnurl-vault src/proto/note_url.c). The
// point of the format is that a stranger's phone camera opens it at all,
// which lnurlw:// never did (issue #26).
//
// It deliberately does NOT accept the note by itself. The link is money and
// it arrived from someone else — the person sees what they are taking and
// from which mint before anything is fetched or stored.
//
// Fork (2026-12-08): im Röhren-Stil und deutsch statt des englischen Dialogs; „Einlösen“ übergibt wie
// Empfangen → Einfügen an die Startseite (uebergabe.ts), dort zählt das Zählwerk hinauf.
const Claim: Component = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const note = createMemo(() => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(searchParams)) {
      if (typeof value === 'string') params.set(key, value)
    }
    return claimLinkToNoteInput(params)
  })
  const angaben = createMemo(() => {
    const n = note()
    const url = n ? resolveNoteInput(n) : null
    if (!url) return null
    const msat = noteDeclaredAmount(url)
    return {
      stelle: serverOf(url),
      sats: msat === null ? null : Math.floor(msat / 1000)
    }
  })

  return (
    <RequireWallet>
      <div id="claim" class="page rz-empfangen">
        <div class="rz-seitenkopf">
          <A href="/wallet" class="rz-zurueck" aria-label="Zurück zur Wallet">
            ‹
          </A>
          <h2>Schein einlösen</h2>
        </div>
        <Show
          when={note() && angaben()}
          fallback={
            <>
              <p class="rz-erkannt fremd">
                Dieser Link ist kein Schein. Wurde der Code ganz gescannt? Er
                trägt eine Ausgabestelle und ein Geheimnis — fehlt eines, lässt
                er sich nicht einlösen.
              </p>
              <A href="/wallet" class="rz-knopf an rz-weiter rz-link-knopf">
                <span class="lbl">Zur Wallet</span>
              </A>
            </>
          }
        >
          {a => (
            <>
              <p class="rz-hinweis">
                Jemand gibt dir einen Schein
                {a().sats !== null
                  ? ` über ${a().sats!.toLocaleString('de-DE')} Sats`
                  : ''}{' '}
                von {a().stelle}. Erst mit „Einlösen“ holt die Wallet ihn zu
                dir.
              </p>
              <button
                type="button"
                class="rz-knopf an rz-weiter"
                onClick={() => {
                  setEingang(note()!)
                  navigate('/wallet')
                }}
              >
                <span class="lbl">Einlösen</span>
              </button>
              <A href="/wallet" class="rz-leise rz-mitte rz-block">
                Nicht einlösen
              </A>
            </>
          )}
        </Show>
      </div>
    </RequireWallet>
  )
}

export default Claim
