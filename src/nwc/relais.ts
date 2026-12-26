// Ein Relay, ein WebSocket (NIP-01): abonnieren, veröffentlichen, nach Abbruch selbst neu verbinden
// (2 s, 4 s … höchstens 60 s). Das Abo wird nach jedem Neuverbinden erneuert. Rein bis auf WebSocket.
import type {Ereignis} from './ereignis'

export type Filter = {kinds?: number[]; '#p'?: string[]; since?: number}
// abgelehnt: verbunden, aber das Relay hat das Abo geschlossen (CLOSED) — es kommt nichts an
export type RelaisZustand = 'verbindet' | 'verbunden' | 'getrennt' | 'abgelehnt'

export class Relais {
  private ws: WebSocket | null = null
  private abo: {id: string; filter: Filter[]} | null = null
  private warte = 2000
  private aus = false
  private abgelehnt = false
  private uhr: ReturnType<typeof setTimeout> | undefined
  private offen = new Map<string, (ok: boolean, text: string) => void>()

  constructor(
    readonly url: string,
    private beiEreignis: (e: Ereignis) => void,
    private beiZustand: (z: RelaisZustand) => void = () => {},
    private Sockel: typeof WebSocket = WebSocket
  ) {}

  verbinde(): void {
    this.aus = false
    this.beiZustand('verbindet')
    const ws = new this.Sockel(this.url)
    this.ws = ws
    ws.onopen = () => {
      this.warte = 2000
      this.abgelehnt = false
      this.beiZustand('verbunden')
      if (this.abo)
        ws.send(JSON.stringify(['REQ', this.abo.id, ...this.abo.filter]))
    }
    ws.onmessage = m => {
      let d: unknown
      try {
        d = JSON.parse(String(m.data))
      } catch {
        return
      }
      if (!Array.isArray(d)) return
      if (d[0] === 'EVENT' && d[1] === this.abo?.id && d[2])
        this.beiEreignis(d[2] as Ereignis)
      if (d[0] === 'CLOSED' && d[1] === this.abo?.id) {
        this.abgelehnt = true
        this.beiZustand('abgelehnt')
      }
      if (d[0] === 'EOSE' && d[1] === this.abo?.id && this.abgelehnt) {
        this.abgelehnt = false
        this.beiZustand('verbunden')
      }
      if (d[0] === 'OK') {
        this.offen.get(d[1])?.(!!d[2], String(d[3] ?? ''))
        this.offen.delete(d[1])
      }
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.beiZustand('getrennt')
      if (this.aus) return
      this.uhr = setTimeout(() => this.verbinde(), this.warte)
      this.warte = Math.min(this.warte * 2, 60_000)
    }
    ws.onerror = () => ws.close()
  }

  // mehrere Filter = oder
  abonniere(filter: Filter[], id = 'nwc'): void {
    this.abo = {id, filter}
    if (this.ws?.readyState === 1)
      this.ws.send(JSON.stringify(['REQ', id, ...filter]))
  }

  // wartet auf das OK des Relays (höchstens 10 s)
  sende(e: Ereignis): Promise<boolean> {
    return new Promise(fertig => {
      if (this.ws?.readyState !== 1) return fertig(false)
      const uhr = setTimeout(() => {
        this.offen.delete(e.id)
        fertig(false)
      }, 10_000)
      this.offen.set(e.id, ok => {
        clearTimeout(uhr)
        fertig(ok)
      })
      this.ws.send(JSON.stringify(['EVENT', e]))
    })
  }

  schliesse(): void {
    this.aus = true
    clearTimeout(this.uhr)
    const ws = this.ws
    this.ws = null
    ws?.close()
  }
}
