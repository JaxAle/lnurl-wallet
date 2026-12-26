/* @refresh reload */
import {ErrorBoundary} from 'solid-js'
import {render} from 'solid-js/web'
import {Route, HashRouter, Navigate} from '@solidjs/router'
import {Toaster} from 'solid-toast'
import {registerSW} from 'virtual:pwa-register'

import {WalletProvider} from './WalletContext'
import {DeviceProvider} from './DeviceContext'
import {notify, NotifyKind} from './helpers'
import '@fontsource/jost/300.css'
import '@fontsource/jost/400.css'
import '@fontsource/jost/500.css'
import '@fontsource/jost/600.css'
import './styles/style.scss'
import './styles/background.scss'

import Nav from './components/Nav'
import Footer from './components/Footer'
import AddressAutoScanner from './components/AddressAutoScanner'
import Wallet from './pages/Wallet'
import Reiter from './roehren/Reiter'
import Senden from './roehren/Senden'
import Kassa from './roehren/Kassa'
import Tombola from './roehren/Tombola'
import './roehren/haut' // gewählte Haut (Röhren/Fallblatt) gleich beim Start — vor der Leuchtkraft
import './roehren/leuchtkraft' // gewählte Leuchtkraft gleich beim Start
import Empfangen from './roehren/Empfangen'
import Mint from './pages/Mint'
import Activity from './pages/Activity'
import Docs from './pages/Docs'
import Vault from './pages/Vault'
import Claim from './pages/Claim'
import NichtGefunden from './roehren/NichtGefunden'
import Settings from './pages/Settings'
import Einstellungen from './roehren/Einstellungen'
import PasswortSeite from './roehren/PasswortSeite'
import PasswortVergessen from './roehren/PasswortVergessen'
import Willkommen from './roehren/Willkommen'
import Einrichtung from './roehren/Einrichtung'
import SoFunktioniert from './roehren/SoFunktioniert'
import SicherungEinspielen from './roehren/SicherungEinspielen'
import ScheineWiederfinden from './roehren/ScheineWiederfinden'
import Verbindungen from './roehren/Verbindungen'
import Extras from './roehren/Extras'
import {meldeNeueFassung} from './roehren/NeueFassung'
// früh laden: fängt das Installieren-Angebot des Browsers ab (Android/Chromium)
import './roehren/alsApp'
import Geschenkkarte from './roehren/Geschenkkarte'
import Entwickler from './roehren/Entwickler'
import WoerterSeite from './roehren/WoerterSeite'
import Bezahlen from './roehren/Bezahlen'
import VerschluesselungErneuern from './roehren/VerschluesselungErneuern'
import AddonRun from './pages/AddonRun'

const root = document.getElementById('root')

if (import.meta.env.DEV && !(root instanceof HTMLElement)) {
  throw new Error(
    'Root element not found. Did you forget to add it to your index.html? Or maybe the id attribute got misspelled?'
  )
}

const App = (props: any) => {
  return (
    <WalletProvider>
      <DeviceProvider>
        {/* solid-toast's default top offset sits right under the viewport
        edge, which the fixed nav (taller still on mobile, see .nav-toggle in
        style.scss) then overlaps - pushed down past it instead */}
        {/* Fork: Meldungen unten statt oben rechts — oben steht das Röhren-Zählwerk, und eine
        Meldung genau darüber verdeckte das Hinaufzählen (Gerhard am Pixel, 2026-10-11); 104 px:
        über der Reiterleiste */}
        {/* Fork: Meldungen oben unter der Kopfzeile, nicht über Tastatur und Knöpfen; dunkles Glas
        statt weißem Kästchen (Steve, 2026-10-24) */}
        <Toaster
          position="top-center"
          containerStyle={{top: 'calc(env(safe-area-inset-top, 0px) + 58px)'}}
          toastOptions={{
            duration: 5000,
            style: {
              background: 'rgba(14, 10, 7, 0.96)',
              color: '#f4ebdf',
              border: '1px solid rgba(255, 154, 42, 0.35)',
              'border-radius': '14px',
              'box-shadow': '0 10px 28px rgba(0, 0, 0, 0.55)',
              'font-family': "'Jost', 'Futura', system-ui, sans-serif",
              'font-weight': '300',
              'font-size': '15px',
              'line-height': '1.35',
              padding: '10px 14px',
              'max-width': '92vw'
            }
          }}
        />
        <Nav />
        {/* mounted once, wallet-wide, regardless of which page is open -
        same reasoning as WalletContext.tsx's own auto-lock ticking effect
        (this needs useWallet(), so it can't live inside WalletContext
        itself) - see the component's own top comment for what it does and
        does not cover */}
        <AddressAutoScanner />
        {/* a render-time throw (e.g. one malformed stored record) must
        never take down the whole app shell - show a recoverable error
        instead of a permanently blank page */}
        <ErrorBoundary
          fallback={(err: Error) => (
            <div class="page">
              <h2>Something went wrong</h2>
              <p>
                The last view failed to render ({err.message}). Your notes are
                still safe in storage - reload the page, and if this keeps
                happening, use Settings to export a backup.
              </p>
            </div>
          )}
        >
          {props.children}
        </ErrorBoundary>
        <Footer />
        <Reiter />
      </DeviceProvider>
    </WalletProvider>
  )
}

const cleanup = render(
  () => (
    <HashRouter root={App}>
      <Route path="/" component={Willkommen} />
      <Route path="/ueber" component={SoFunktioniert} />
      <Route path="/wallet" component={Wallet} />
      {/* Fork: Reiter „Scheine“ (Profi-Modus) — dieselbe Seite, nur die Liste */}
      <Route path="/scheine" component={() => <Wallet ansicht="scheine" />} />
      <Route
        path="/scheine/werkstatt"
        component={() => <Wallet ansicht="werkstatt" />}
      />
      <Route path="/senden" component={Senden} />
      <Route path="/bezahlen" component={Bezahlen} />
      <Route path="/empfangen" component={Empfangen} />
      <Route
        path="/empfangen/scannen"
        component={() => <Empfangen weg="scannen" />}
      />
      <Route
        path="/empfangen/einfuegen"
        component={() => <Empfangen weg="einfuegen" />}
      />
      <Route path="/setup" component={Einrichtung} />
      <Route path="/mint" component={() => <Mint ansicht="liste" />} />
      <Route
        path="/mint/hinzufuegen"
        component={() => <Mint ansicht="hinzufuegen" />}
      />
      <Route
        path="/mint/stelle/:host"
        component={() => <Mint ansicht="stelle" />}
      />
      <Route path="/mint/werkstatt" component={Mint} />
      <Route path="/aufladen" component={() => <Mint aufladen />} />
      {/* /mints merged into /mint (trusted-mint management now lives at
      the bottom of that page) - kept as a redirect so old links/bookmarks
      still land somewhere useful instead of 404ing */}
      <Route path="/mints" component={() => <Navigate href="/mint" />} />
      {/* /melt merged into /wallet (MeltDialog, opened from the "Melt" hero
      button or automatically via a pasted invoice in Receive - see
      meltHandoff.ts) - kept as a redirect so old links/bookmarks still land
      somewhere useful instead of 404ing */}
      <Route path="/melt" component={() => <Navigate href="/wallet" />} />
      <Route path="/activity" component={Activity} />
      {/* /backup merged into /settings (backup/restore/forget now live
      alongside the other wallet-wide settings there) - kept as a redirect
      so old links/bookmarks still land somewhere useful instead of 404ing */}
      <Route path="/backup" component={() => <Navigate href="/settings" />} />
      <Route path="/docs" component={Docs} />
      <Route path="/settings" component={Einstellungen} />
      <Route path="/settings/erweitert" component={Settings} />
      <Route path="/settings/passwort" component={PasswortSeite} />
      <Route path="/passwort-vergessen" component={PasswortVergessen} />
      <Route path="/settings/wiederfinden" component={ScheineWiederfinden} />
      <Route path="/settings/nwc" component={Verbindungen} />
      <Route path="/extras" component={Extras} />
      <Route path="/extras/geschenkkarte" component={Geschenkkarte} />
      <Route path="/extras/kassa" component={Kassa} />
      <Route path="/extras/tombola" component={Tombola} />
      <Route path="/extras/entwickler" component={Entwickler} />
      <Route path="/settings/woerter" component={WoerterSeite} />
      <Route
        path="/settings/sicherung-einspielen"
        component={SicherungEinspielen}
      />
      <Route
        path="/settings/verschluesselung"
        component={VerschluesselungErneuern}
      />
      <Route path="/addons/:addonId" component={AddonRun} />
      <Route path="/vault" component={Vault} />
      <Route path="/claim" component={Claim} />
      {/* /address merged into /mint (claiming/checking/unclaiming/auto-
      check now live in that trusted-mint card's own "@" dialog, see
      AddressDialog.tsx) - kept as a redirect so old links/bookmarks still
      land somewhere useful instead of 404ing */}
      <Route path="/address" component={() => <Navigate href="/mint" />} />
      <Route path="*" component={NichtGefunden} />
    </HashRouter>
  ),
  root!
)

if (import.meta.hot) {
  import.meta.hot.dispose(cleanup)
}

// 'prompt' registerType (see vite.config.ts) means a waiting update never
// takes over on its own - the reload is only ever whatever this notice's
// button triggers, so a build never swaps out from under an in-progress
// signing/melt action
const updateSW = registerSW({
  // Fork: nicht als schwebendes Kästchen (über dem Röhrenschloss kaum lesbar), sondern als Zeile oben
  // auf der Startseite der geöffneten Wallet (roehren/NeueFassung.tsx, Gerhard 2026-10-19)
  onNeedRefresh: () => meldeNeueFassung(() => void updateSW(true)),
  // Fork: keine Erfolgsmeldung beim ersten Start — sie sagt dem Teilnehmer nichts (Steve)
  onOfflineReady: () => {}
})
