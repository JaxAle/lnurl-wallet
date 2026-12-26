// Nostr Wallet Connect in den Einstellungen (Gerhard 2026-12-26, Idee-Karte NWC): Verbindung anlegen,
// Link/QR zeigen, bis die App sich zum ersten Mal meldet, Limits, widerrufen.
import type {Component} from 'solid-js'
import {createMemo, createSignal, For, Show} from 'solid-js'
import {A} from '@solidjs/router'

import Qr from '../components/Qr'
import {notify, NotifyKind} from '../helpers'
import {useWallet} from '../WalletContext'
import {
  aktive,
  bearbeiteAngaben,
  imMonat,
  JE_VORSCHLAG,
  legeAn,
  limitAus,
  MONAT_VORSCHLAG,
  RELAY_VORGABE,
  verbindungen,
  vergiss,
  widerrufe,
  type Verbindung
} from '../nwc/verbindungen'
import {Gruppe, Zeile} from './Bedienfeld'
import {antwortetHier, relaisZustand} from './NwcWache'
import Rueckfrage from './Rueckfrage'
import './roehren.css'

const zahl = (n: number) => n.toLocaleString('de-DE')
const ZUSTAND = {
  verbunden: 'verbunden',
  verbindet: 'verbindet …',
  getrennt: 'getrennt',
  abgelehnt: 'lehnt die Abfrage ab'
}

// Name und Limits — beim Anlegen und beim Ändern dieselben Felder
const Felder: Component<{
  id: string
  name: string
  setName: (v: string) => void
  monat: string
  setMonat: (v: string) => void
  je: string
  setJe: (v: string) => void
  monatVorschlag: number
  jeVorschlag: number
}> = p => (
  <>
    <label class="rz-feldname" for={`${p.id}-name`}>
      Name der App
    </label>
    <input
      id={`${p.id}-name`}
      class="rz-feld"
      value={p.name}
      placeholder="z. B. Hopp"
      autocomplete="off"
      onInput={e => p.setName(e.currentTarget.value)}
    />
    <label class="rz-feldname" for={`${p.id}-monat`}>
      Limit im Monat (Sats)
    </label>
    <input
      id={`${p.id}-monat`}
      class="rz-feld"
      inputmode="numeric"
      value={p.monat}
      placeholder={zahl(p.monatVorschlag)}
      onInput={e => p.setMonat(e.currentTarget.value)}
    />
    <label class="rz-feldname" for={`${p.id}-je`}>
      Höchstens je Zahlung (Sats)
    </label>
    <input
      id={`${p.id}-je`}
      class="rz-feld"
      inputmode="numeric"
      value={p.je}
      placeholder={zahl(p.jeVorschlag)}
      onInput={e => p.setJe(e.currentTarget.value)}
    />
  </>
)

const Verbindungen: Component = () => {
  const {state} = useWallet()
  const [name, setName] = createSignal('')
  const [monat, setMonat] = createSignal('')
  const [je, setJe] = createSignal('')
  const [relay, setRelay] = createSignal('')
  const [neu, setNeu] = createSignal<{name: string; link: string} | null>(null)
  const [frage, setFrage] = createSignal<Verbindung | null>(null)
  // gerade offen zum Ändern; widerruft ein anderer Tab sie, geht es zurück zur Liste
  const [offenId, setOffenId] = createSignal('')
  const offen = createMemo(() => aktive().find(v => v.id === offenId()))
  const [nameNeu, setNameNeu] = createSignal('')
  const [monatNeu, setMonatNeu] = createSignal('')
  const [jeNeu, setJeNeu] = createSignal('')

  const oeffne = (v: Verbindung) => {
    setNameNeu(v.name)
    setMonatNeu(String(v.limitMonatSats))
    setJeNeu(String(v.limitZahlungSats))
    setOffenId(v.id)
  }
  const uebernehmen = () => {
    const v = offen()!
    if (!nameNeu().trim())
      return notify('Gib der Verbindung einen Namen.', NotifyKind.ERROR)
    const limitMonatSats = limitAus(monatNeu(), v.limitMonatSats)
    const limitZahlungSats = limitAus(jeNeu(), v.limitZahlungSats)
    if (limitMonatSats === null || limitZahlungSats === null)
      return notify('Limits bitte als ganze Sats eingeben.', NotifyKind.ERROR)
    bearbeiteAngaben(v.id, {name: nameNeu(), limitMonatSats, limitZahlungSats})
    setOffenId('')
    notify('Verbindung geändert.', NotifyKind.SUCCESS)
  }

  const anlegen = () => {
    if (!name().trim())
      return notify('Gib der Verbindung einen Namen.', NotifyKind.ERROR)
    const imMonatSats = limitAus(monat(), MONAT_VORSCHLAG)
    const jeSats = limitAus(je(), JE_VORSCHLAG)
    if (imMonatSats === null || jeSats === null)
      return notify('Limits bitte als ganze Sats eingeben.', NotifyKind.ERROR)
    const url = relay().trim() || RELAY_VORGABE
    if (!/^wss:\/\/\S+$/.test(url))
      return notify('Das Relay muss mit wss:// beginnen.', NotifyKind.ERROR)
    const {verbindung, link} = legeAn(name(), imMonatSats, jeSats, url)
    for (const leeren of [setName, setMonat, setJe, setRelay]) leeren('')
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
      antwortetHier()
        ? `${v.relay.replace('wss://', '')} ${ZUSTAND[relaisZustand(v.relay) ?? 'getrennt']}`
        : 'ein anderer Beara-Tab antwortet'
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
            <Show
              when={offen()}
              fallback={
                <>
                  <Gruppe titel="Verbunden">
                    <For
                      each={verbindungen().filter(v => !v.widerrufen)}
                      fallback={
                        <p class="rz-hinweis">Noch keine Verbindung.</p>
                      }
                    >
                      {v => (
                        <>
                          <Zeile
                            label={v.name}
                            unter={unter(v)}
                            wert="ändern"
                            onClick={() => oeffne(v)}
                          />
                          <Show when={v.link}>
                            <Zeile
                              label="Link und QR nochmal zeigen"
                              unter={`Geht, bis sich „${v.name}“ zum ersten Mal meldet`}
                              onClick={() =>
                                setNeu({name: v.name, link: v.link!})
                              }
                            />
                          </Show>
                        </>
                      )}
                    </For>
                  </Gruppe>
                  <Gruppe titel="Neue Verbindung">
                    <p class="rz-hinweis">
                      Je App eine eigene Verbindung. Grau ist ein Vorschlag:
                      Lässt du Limit oder Relay leer, wird der Vorschlag
                      übernommen.
                    </p>
                    <Felder
                      id="nwc"
                      name={name()}
                      setName={setName}
                      monat={monat()}
                      setMonat={setMonat}
                      je={je()}
                      setJe={setJe}
                      monatVorschlag={MONAT_VORSCHLAG}
                      jeVorschlag={JE_VORSCHLAG}
                    />
                    <label class="rz-feldname" for="nwc-relay">
                      Relay
                    </label>
                    <input
                      id="nwc-relay"
                      class="rz-feld"
                      value={relay()}
                      placeholder={RELAY_VORGABE}
                      autocapitalize="off"
                      spellcheck={false}
                      onInput={e => setRelay(e.currentTarget.value)}
                    />
                    <button
                      type="button"
                      class="rz-knopf an rz-weiter rz-nwc-knopf"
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
              {v => (
                <Gruppe titel={`„${v().name}“ ändern`}>
                  <p class="rz-hinweis">
                    Die App merkt davon nichts, ihr Link gilt weiter. Das Relay
                    lässt sich nicht ändern, es steckt im Link.
                  </p>
                  <Felder
                    id="nwc-a"
                    name={nameNeu()}
                    setName={setNameNeu}
                    monat={monatNeu()}
                    setMonat={setMonatNeu}
                    je={jeNeu()}
                    setJe={setJeNeu}
                    monatVorschlag={v().limitMonatSats}
                    jeVorschlag={v().limitZahlungSats}
                  />
                  <button
                    type="button"
                    class="rz-knopf an rz-weiter rz-nwc-knopf"
                    onClick={uebernehmen}
                  >
                    Speichern
                  </button>
                  <button
                    type="button"
                    class="rz-knopf rz-weiter rz-nwc-knopf"
                    onClick={() => setOffenId('')}
                  >
                    Abbrechen
                  </button>
                  <Zeile
                    label="Verbindung widerrufen"
                    unter="Die App kann dann nicht mehr zahlen"
                    onClick={() => setFrage(v())}
                  />
                </Gruppe>
              )}
            </Show>
          }
        >
          {n => (
            <Gruppe titel={`Verbindung „${n().name}“`}>
              <p class="rz-hinweis">
                In der App „Wallet verbinden“ › „Nostr Wallet Connect“ und
                diesen Code scannen oder den Link einfügen.{' '}
                <b>Der Link ist ein Zahlungsrecht</b> bis zum Limit — nicht
                teilen. Du kannst ihn noch einmal zeigen, bis sich die App zum
                ersten Mal gemeldet hat, danach löscht Beara ihn.
              </p>
              <Qr value={n().link} />
              <button
                type="button"
                class="rz-knopf rz-weiter rz-nwc-knopf"
                onClick={() => void kopieren()}
              >
                Link kopieren
              </button>
              <button
                type="button"
                class="rz-knopf an rz-weiter rz-nwc-knopf"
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
