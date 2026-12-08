import type {Component} from 'solid-js'
import {Show} from 'solid-js'
import {A, useParams} from '@solidjs/router'

import RequireWallet from '../components/RequireWallet'
import AddonRenderer from '../addons/Renderer'
import {findAddon} from '../addons/registry'
import {enabledAddonIds} from '../addons/enabled'
import {addonSettingsStore} from '../addons/settingsStore'
import type {Addon} from '../addons/types'
import {extraName} from '../roehren/Extras'

// runs one bundled or custom addon's own `ui` (see Settings.tsx's Addons
// column for the enable/disable/edit list) - gated on both "enabled" (a
// holder's own choice) and an unlocked wallet (addons touch real notes,
// same requirement Mint/Vault already have)
const AddonRun: Component = () => {
  const params = useParams<{addonId: string}>()
  const addon = () => findAddon(params.addonId)

  return (
    <div id="addon-run" class="page rz-einstellungen">
      {/* keyed: switching between two ENABLED addons never flips this
      Show's truthiness (addon() is truthy the whole time, just a
      different addon), and a non-keyed Show only re-invokes its children
      callback on a truthy/falsy transition (see solid-js's own Show
      source) - keyed compares the addon VALUE itself instead, so
      navigating from one addon's page straight to another's actually
      swaps `found`, and everything below (including RunAddon's one-time
      initialState seeding) gets a fresh mount instead of silently
      running the previous addon */}
      <Show
        when={addon()}
        keyed
        fallback={
          // Fork (2026-12-08): Röhren-Stil und deutsch statt der alten Karte
          <>
            <div class="rz-seitenkopf">
              <A
                href="/extras"
                class="rz-zurueck"
                aria-label="Zurück zu den Extras"
              >
                ‹
              </A>
              <h2>Unbekannte Erweiterung</h2>
            </div>
            <p class="rz-hinweis">
              Eine Erweiterung „{params.addonId}“ gibt es in dieser Wallet
              nicht.
            </p>
            <A href="/extras" class="rz-knopf an rz-weiter rz-link-knopf">
              <span class="lbl">Zu den Extras</span>
            </A>
          </>
        }
      >
        {found => (
          <Show
            when={enabledAddonIds().has(found.manifest.id)}
            fallback={
              <>
                <div class="rz-seitenkopf">
                  <A
                    href="/extras"
                    class="rz-zurueck"
                    aria-label="Zurück zu den Extras"
                  >
                    ‹
                  </A>
                  <h2>{extraName(found.manifest.id) ?? found.manifest.name}</h2>
                </div>
                <p class="rz-hinweis">
                  Diese Erweiterung ist ausgeschaltet. Einschalten lässt sie
                  sich unter Extras → Für Entwickler.
                </p>
                <A
                  href="/extras/entwickler"
                  class="rz-knopf an rz-weiter rz-link-knopf"
                >
                  <span class="lbl">Zu „Für Entwickler“</span>
                </A>
              </>
            }
          >
            <RequireWallet>
              {/* Fork: Kopfzeile wie überall — ‹ zurück zu den Extras, deutscher Name (Steve, 2026-10-17) */}
              <div class="rz-seitenkopf rz-extra-kopf">
                <A
                  href="/extras"
                  class="rz-zurueck"
                  aria-label="Zurück zu den Extras"
                >
                  ‹
                </A>
                <h2>{extraName(found.manifest.id) ?? found.manifest.name}</h2>
              </div>
              <RunAddon addon={found} />
            </RequireWallet>
          </Show>
        )}
      </Show>
    </div>
  )
}

const RunAddon: Component<{addon: Addon}> = props => {
  const [settings] = addonSettingsStore(
    props.addon.manifest.id,
    props.addon.manifest.settings?.state ?? {}
  )
  // a fresh run id and the holder's persisted settings are seeded once,
  // at mount, into the addon's own page-local state - not a live binding,
  // so a run can freely diverge from "my usual preference" afterward
  // without writing back to it (see manifest's own state.paper/showAmount
  // defaults, overridden here)
  const initialState = {
    ...props.addon.manifest.state,
    runId: crypto.randomUUID(),
    ...settings()
  }
  return (
    <AddonRenderer addon={props.addon} mode="run" initialState={initialState} />
  )
}

export default AddonRun
