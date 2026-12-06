// Hinweis „Als App speichern“ (Gerhard, 2026-12-06; alsApp.ts): auf Willkommen und Startseite, solange die
// Wallet im Browser-Tab läuft. Am Handy und Tablet — am Rechner nicht (dort keine 7-Tage-Löschung).
import type {Component} from 'solid-js'
import {createSignal, Match, Show, Switch} from 'solid-js'

import {
  installiere,
  installiert,
  istApp,
  kannInstallieren,
  system
} from './alsApp'
import './roehren.css'

const AlsAppHinweis: Component = () => {
  const [offen, setOffen] = createSignal(false)
  const s = system()
  return (
    <Show when={!istApp() && !installiert() && s !== 'andere'}>
      <div class="rz-alsapp">
        <button
          type="button"
          class="rz-hinweiszeile"
          aria-expanded={offen()}
          onClick={() => setOffen(o => !o)}
        >
          Als App speichern — im Browser-Tab kann die Wallet gelöscht werden{' '}
          {offen() ? '‹' : '›'}
        </button>
        <Show when={offen()}>
          <div class="rz-alsapp-text">
            <Switch>
              <Match when={s === 'ios'}>
                <p>
                  Safari löscht die Daten einer Webseite, die 7 Tage nicht
                  geöffnet wurde — mit ihr deine Scheine. Als App gilt das
                  nicht.
                </p>
                <ol>
                  <li>
                    Unten in Safari auf <b>Teilen</b> tippen (Quadrat mit Pfeil
                    nach oben).
                  </li>
                  <li>
                    <b>Zum Home-Bildschirm</b> wählen, dann <b>Hinzufügen</b>.
                  </li>
                  <li>
                    Die Wallet ab jetzt nur noch über das neue Symbol öffnen.
                  </li>
                </ol>
              </Match>
              <Match when={s === 'android'}>
                <p>
                  Der Browser darf die Daten einer Webseite bei Platzmangel
                  löschen — mit ihr deine Scheine. Als App ist sie geschützt.
                </p>
                <Show
                  when={kannInstallieren()}
                  fallback={
                    <ol>
                      <li>
                        Oben rechts im Browser das Menü <b>⋮</b> öffnen.
                      </li>
                      <li>
                        <b>App installieren</b> (oder{' '}
                        <b>Zum Startbildschirm hinzufügen</b>) wählen.
                      </li>
                      <li>
                        Die Wallet ab jetzt nur noch über das neue Symbol
                        öffnen.
                      </li>
                    </ol>
                  }
                >
                  <button
                    type="button"
                    class="rz-knopf an rz-weiter"
                    onClick={() => void installiere()}
                  >
                    <span class="lbl">App installieren</span>
                  </button>
                </Show>
              </Match>
            </Switch>
            <p class="rz-klein">
              Die zwölf Wörter bringen die meisten Scheine zurück, aber nicht
              alle und nicht den Verlauf — darum zusätzlich die Sicherung.
            </p>
          </div>
        </Show>
      </div>
    </Show>
  )
}

export default AlsAppHinweis
