// Nostr Wallet Connect (NIP-47) — beantwortet Anfragen der verbundenen Apps (Hopp, Zap-Programme),
// solange die Wallet entsperrt und offen ist. Kein eigenes Bild. Läuft auch weiter, wenn die Seite
// verdeckt ist, so lange der Browser sie lässt (Durchstich 2026-12-26: wie lange, zeigt erst das Pixel).
// Die Logik liegt in src/nwc/ (rein), hier nur die Verdrahtung mit Wallet und Relays.
import type {Component} from 'solid-js'
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  untrack
} from 'solid-js'

import {useDevice} from '../DeviceContext'
import {requireDeviceClient} from '../deviceOrchestration'
import {useWallet} from '../WalletContext'
import {bearbeite, MAX_ALTER_S} from '../nwc/dienst'
import {echt, pubVon, signiere, tag, type Ereignis} from '../nwc/ereignis'
import {
  entschluessele,
  gespraechsSchluessel,
  verschluessele
} from '../nwc/nip44'
import {entschluessele04, verschluessele04} from '../nwc/nip04'
import {Relais, type RelaisZustand} from '../nwc/relais'
import {
  aktive,
  nachlesen,
  speichere,
  verbindungen,
  type Verbindung
} from '../nwc/verbindungen'
import {werkzeug} from '../nwc/zahlen'

const [zustaende, setZustaende] = createSignal<Record<string, RelaisZustand>>(
  {}
)
export const relaisZustand = (url: string): RelaisZustand | undefined =>
  zustaende()[url]

// Von mehreren offenen Tabs antwortet immer nur einer, sonst zahlt jeder dieselbe Anfrage. Schließt oder
// sperrt sich der eine, übernimmt der nächste (Web Lock, wie storageLock.ts).
const SPERRE = 'fork-nwc'
const [dran, setDran] = createSignal(false)
export const antwortetHier = dran

const ANFRAGE = 23194
const ANTWORT = 23195
const INFO = 13194

const NwcWache: Component = () => {
  const {bearers, addBearer, updateBearer, removeBearer, logActivity} =
    useWallet()
  const {client: deviceClient} = useDevice()
  const w = werkzeug(
    bearers,
    {
      bearers,
      addBearer,
      updateBearer,
      removeBearer,
      logActivity,
      deviceClient,
      requireDeviceClient
    },
    speichere
  )
  const relais = new Map<string, Relais>()
  const ketten = new Map<string, Promise<void>>()

  const zuDienst = (servicePub: string): Verbindung | undefined =>
    aktive().find(v => pubVon(v.dienstPriv) === servicePub)

  const info = (v: Verbindung) =>
    signiere(
      {
        kind: INFO,
        tags: [['encryption', 'nip44_v2 nip04']],
        content: 'pay_invoice get_balance get_info'
      },
      v.dienstPriv
    )

  const empfange = (url: string, e: Ereignis) => {
    if (e.kind !== ANFRAGE || !echt(e)) return
    const v = zuDienst(tag(e, 'p') ?? '')
    if (!v || e.pubkey !== v.appPub) return
    const ablauf = Number(tag(e, 'expiration'))
    if (ablauf && ablauf < Date.now() / 1000) return
    const nip44 = tag(e, 'encryption') === 'nip44_v2'
    let inhalt: string
    try {
      inhalt = nip44
        ? entschluessele(
            e.content,
            gespraechsSchluessel(v.dienstPriv, e.pubkey)
          )
        : entschluessele04(e.content, v.dienstPriv, e.pubkey)
    } catch {
      return
    }
    // je Verbindung eine Anfrage nach der anderen (Profil: Limit und Abbuchung dürfen sich nicht kreuzen)
    const vorher = ketten.get(v.id) ?? Promise.resolve()
    const jetzt = vorher.then(async () => {
      const frisch = verbindungen().find(x => x.id === v.id)
      if (!frisch) return
      const r = await bearbeite(
        {id: e.id, created_at: e.created_at, inhalt},
        frisch,
        w
      )
      if (!r) return
      const text = JSON.stringify(r.antwort)
      const content = nip44
        ? verschluessele(text, gespraechsSchluessel(v.dienstPriv, e.pubkey))
        : verschluessele04(text, v.dienstPriv, e.pubkey)
      const tags = [
        ['p', e.pubkey],
        ['e', e.id],
        ...(nip44 ? [['encryption', 'nip44_v2']] : [])
      ]
      await relais
        .get(url)
        ?.sende(signiere({kind: ANTWORT, tags, content}, v.dienstPriv))
    })
    ketten.set(
      v.id,
      jetzt.catch(() => {})
    )
  }

  // nur neu abonnieren, wenn sich Relays oder Verbindungen ändern — nicht bei jeder beantworteten Anfrage
  const plan = createMemo(() =>
    aktive()
      .map(v => `${v.relay} ${pubVon(v.dienstPriv)}`)
      .sort()
      .join('|')
  )
  createEffect(() => {
    if (!dran()) return
    plan()
    const akt = untrack(aktive)
    const jeRelay = new Map<string, Verbindung[]>()
    for (const v of akt)
      jeRelay.set(v.relay, [...(jeRelay.get(v.relay) ?? []), v])
    for (const [url, r] of relais)
      if (!jeRelay.has(url)) {
        r.schliesse()
        relais.delete(url)
      }
    for (const [url, liste] of jeRelay) {
      let r = relais.get(url)
      // Relay steht schon: eine neu angelegte Verbindung gleich ankündigen. Manche Apps (noStrudel)
      // warten auf das Info-Ereignis, bevor sie überhaupt fragen.
      if (r && untrack(zustaende)[url] === 'verbunden')
        for (const v of liste) void r.sende(info(v))
      if (!r) {
        r = new Relais(
          url,
          e => empfange(url, e),
          z => {
            setZustaende(s => ({...s, [url]: z}))
            // nach jedem (Neu-)Verbinden sagen, was diese Wallet kann
            if (z === 'verbunden')
              for (const v of aktive().filter(x => x.relay === url))
                void relais.get(url)?.sende(info(v))
          }
        )
        relais.set(url, r)
        r.verbinde()
      }
      // je Verbindung ein eigener Filter: relay.getalby.com schließt Abos mit mehreren Schlüsseln in
      // einem Filter („blocked: Request rejected“, gemessen 2026-12-26) — dann hört Beara gar nichts
      const since = Math.floor(Date.now() / 1000) - MAX_ALTER_S
      r.abonniere(
        liste.map(v => ({
          kinds: [ANFRAGE],
          '#p': [pubVon(v.dienstPriv)],
          since
        }))
      )
    }
  })

  const abbruch = new AbortController()
  let loslassen = () => {}
  onMount(() => {
    const locks = navigator.locks
    // ohne Web Locks (alter Browser, http) antwortet jeder Tab wie bisher
    if (!locks) return void setDran(true)
    void locks
      .request(SPERRE, {signal: abbruch.signal}, () => {
        if (abbruch.signal.aborted) return
        nachlesen()
        setDran(true)
        return new Promise<void>(fertig => (loslassen = fertig))
      })
      .catch(() => {})
  })

  onCleanup(() => {
    abbruch.abort()
    setDran(false)
    // laufende Zahlungen erst zu Ende verbuchen, dann darf der nächste Tab
    void Promise.all(ketten.values()).then(() => loslassen())
    for (const r of relais.values()) r.schliesse()
    relais.clear()
    setZustaende({})
  })
  return null
}

export default NwcWache
