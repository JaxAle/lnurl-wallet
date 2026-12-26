import {describe, expect, it} from 'vitest'
import {Relais} from './relais'
import {neuerSchluessel, signiere} from './ereignis'

class Falsch {
  static letzter: Falsch
  readyState = 0
  gesendet: unknown[] = []
  onopen?: () => void
  onmessage?: (m: {data: string}) => void
  onclose?: () => void
  onerror?: () => void
  constructor(readonly url: string) {
    Falsch.letzter = this
  }
  send(s: string) {
    this.gesendet.push(JSON.parse(s))
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  auf() {
    this.readyState = 1
    this.onopen?.()
  }
  bekomme(d: unknown) {
    this.onmessage?.({data: JSON.stringify(d)})
  }
}

describe('Relais', () => {
  it('abonniert beim Öffnen, liefert Ereignisse, wartet auf OK', async () => {
    const empfangen: string[] = []
    const r = new Relais(
      'wss://x',
      e => empfangen.push(e.id),
      undefined,
      Falsch as any
    )
    r.abonniere([{kinds: [23194], '#p': ['ab']}])
    r.verbinde()
    const ws = Falsch.letzter
    ws.auf()
    expect(ws.gesendet[0]).toEqual([
      'REQ',
      'nwc',
      {kinds: [23194], '#p': ['ab']}
    ])
    ws.bekomme(['EVENT', 'nwc', {id: 'e1'}])
    ws.bekomme(['EVENT', 'fremd', {id: 'e2'}])
    expect(empfangen).toEqual(['e1'])
    const e = signiere({kind: 23195, tags: [], content: 'x'}, neuerSchluessel())
    const ok = r.sende(e)
    ws.bekomme(['OK', e.id, true, ''])
    expect(await ok).toBe(true)
    r.schliesse()
  })

  it('schickt je Verbindung einen eigenen Filter und meldet ein abgelehntes Abo', () => {
    const z: string[] = []
    const r = new Relais(
      'wss://x',
      () => {},
      x => z.push(x),
      Falsch as any
    )
    const a = {kinds: [23194], '#p': ['aa']}
    const b = {kinds: [23194], '#p': ['bb']}
    r.verbinde()
    const ws = Falsch.letzter
    ws.auf()
    r.abonniere([a, b])
    expect(ws.gesendet).toEqual([['REQ', 'nwc', a, b]])
    ws.bekomme(['EOSE', 'nwc'])
    ws.bekomme(['CLOSED', 'fremd', ''])
    expect(z).toEqual(['verbindet', 'verbunden'])
    ws.bekomme(['CLOSED', 'nwc', 'blocked'])
    ws.bekomme(['EOSE', 'nwc'])
    expect(z.slice(2)).toEqual(['abgelehnt', 'verbunden'])
    r.schliesse()
  })
})
