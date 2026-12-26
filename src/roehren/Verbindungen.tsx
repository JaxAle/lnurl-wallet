// Nostr Wallet Connect in den Einstellungen (Gerhard 2026-12-26, Idee-Karte NWC): Verbindung anlegen,
// Link/QR einmal zeigen (das Geheimnis bleibt nicht in der Wallet), Limits, widerrufen.
import type {Component} from 'solid-js'
import {createSignal, For, Show} from 'solid-js'
import {A} from '@solidjs/router'

import Qr from '../components/Qr'
import {notify, NotifyKind} from '../helpers'
import {useWallet} from '../WalletContext'
import {
  imMonat,
  legeAn,
  RELAY_VORGABE,
  verbindungen,
  vergiss,
  widerrufe,
  type Verbindung
} from '../nwc/verbindungen'
import {Gruppe, Zeile} from './Bedienfeld'
import {relaisZustand} from './NwcWache'
import Rueckfrage from './Rueckfrage'
import './roehren.css'

const zahl = (n: number) => n.toLocaleString('de-DE')
const ZUSTAND = {
  verbunden: 'verbunden',
  verbindet: 'verbindet …',
  getrennt: 'getrennt'
}

const Verbindungen: Component = () => {
  const {state} = useWallet()
  const [name, setName] = createSignal('Hopp')
  const [monat, setMonat] = createSignal(5000)
  const [je, setJe] = createSignal(1000)
  const [relay, setRelay] = createSignal(RELAY_VORGABE)
  const [neu, setNeu] = createSignal<{name: string; link: string} | null>(null)
  const [frage, setFrage] = createSignal<Verbindung | null>(null)

  const anlegen = () => {
    if (!/^wss:\/\/\S+$/.test(relay().trim()))
      return notify('Das Relay muss mit wss:// beginnen.', NotifyKind.ERROR)
    const {verbindung, link} = legeAn(name(), monat(), je(), relay().trim())
    setNeu({name: verbindung.name, link})
  }
  const kopieren = async () => {
    try {
      await navigator.clipboard.writeText(neu()!.link)
      notify('Verbindungslink kopiert.', NotifyKind.SUCCESS)
    } catch {
      notify('Kopieren ging nicht — QR scannen.', NotifyKind.ERROR)
    }
  }
  const unter = (v: Verbindung) => {
    const m = imMonat(v)
    const teile = [
      `${zahl(Math.ceil(m.ausgegebenMsat / 1000))} von ${zahl(v.limitMonatSats)} Sats diesen Monat`,
      `höchstens ${zahl(v.limitZahlungSats)} je Zahlung`,
      `${v.relay.replace('wss://', '')} ${ZUSTAND[relaisZustand(v.relay) ?? 'getrennt']}`
    ]
    if (v.zuletzt)
      teile.push(
        `zuletzt ${new Date(v.zuletzt).toLocaleString('de-AT', {dateStyle: 'short', timeStyle: 'short'})}`
      )
    return teile.join(' · ')
  }

  return (
    <div class="page rz-einstellungen">
      <div class="rz-seitenkopf">
        <A href="/settings" class="rz-zurueck" aria-label="Zurück">
          ‹
        </A>
        <h2>Nostr Wallet Connect</h2>
      </div>
      <Show
        when={state() === 'unlocked'}
        fallback={<p class="rz-hinweis">Entsperre zuerst die Wallet.</p>}
      >
        <p class="rz-hinweis">
          Apps wie Hopp zahlen damit Zaps aus deinen Scheinen — nur solange
          Beara offen ist. Bezahlen und Guthaben, sonst nichts.
        </p>
        <Show
          when={neu()}
          fallback={
            <>
              <Gruppe titel="Verbunden">
                <For
                  each={verbindungen().filter(v => !v.widerrufen)}
                  fallback={<p class="rz-hinweis">Noch keine Verbindung.</p>}
                >
                  {v => (
                    <Zeile
                      label={v.name}
                      unter={unter(v)}
                      wert="widerrufen"
                      onClick={() => setFrage(v)}
                    />
                  )}
                </For>
              </Gruppe>
              <Gruppe titel="Neue Verbindung">
                <label class="rz-feldname" for="nwc-name">
                  Name der App
                </label>
                <input
                  id="nwc-name"
                  class="rz-feld"
                  value={name()}
                  onInput={e => setName(e.currentTarget.value)}
                />
                <label class="rz-feldname" for="nwc-monat">
                  Limit im Monat (Sats)
                </label>
                <input
                  id="nwc-monat"
                  class="rz-feld"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  value={monat()}
                  onInput={e =>
                    setMonat(
                      Math.max(
                        1,
                        Math.floor(Number(e.currentTarget.value) || 0)
                      )
                    )
                  }
                />
                <label class="rz-feldname" for="nwc-je">
                  Höchstens je Zahlung (Sats)
                </label>
                <input
                  id="nwc-je"
                  class="rz-feld"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  value={je()}
                  onInput={e =>
                    setJe(
                      Math.max(
                        1,
                        Math.floor(Number(e.currentTarget.value) || 0)
                      )
                    )
                  }
                />
                <label class="rz-feldname" for="nwc-relay">
                  Relay
                </label>
                <input
                  id="nwc-relay"
                  class="rz-feld"
                  value={relay()}
                  autocapitalize="off"
                  spellcheck={false}
                  onInput={e => setRelay(e.currentTarget.value)}
                />
                <button
                  type="button"
                  class="rz-knopf an rz-weiter"
                  onClick={anlegen}
                >
                  Verbindung anlegen
                </button>
              </Gruppe>
              <For each={verbindungen().filter(v => v.widerrufen)}>
                {v => (
                  <Zeile
                    label={`${v.name} (widerrufen)`}
                    unter="Antippen entfernt den Eintrag"
                    onClick={() => vergiss(v.id)}
                  />
                )}
              </For>
            </>
          }
        >
          {n => (
            <Gruppe titel={`Verbindung „${n().name}“`}>
              <p class="rz-hinweis">
                In der App „Wallet verbinden“ › „Nostr Wallet Connect“ und
                diesen Code scannen oder den Link einfügen.{' '}
                <b>Der Link ist ein Zahlungsrecht</b> bis zum Limit — nicht
                teilen. Er wird nur jetzt gezeigt.
              </p>
              <Qr value={n().link} />
              <button
                type="button"
                class="rz-knopf"
                onClick={() => void kopieren()}
              >
                Link kopieren
              </button>
              <button
                type="button"
                class="rz-knopf an rz-weiter"
                onClick={() => setNeu(null)}
              >
                Fertig
              </button>
            </Gruppe>
          )}
        </Show>
      </Show>
      <Show when={frage()}>
        {v => (
          <Rueckfrage
            titel={`„${v().name}“ widerrufen?`}
            ja="Widerrufen"
            onJa={() => {
              widerrufe(v().id)
              setFrage(null)
            }}
            onNein={() => setFrage(null)}
          >
            Die App kann danach nicht mehr aus Beara zahlen. Für einen neuen
            Versuch legst du eine neue Verbindung an.
          </Rueckfrage>
        )}
      </Show>
    </div>
  )
}

export default Verbindungen
