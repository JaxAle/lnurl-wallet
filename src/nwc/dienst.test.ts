import {describe, expect, it} from 'vitest'
import {bearbeite, type Ergebnis, type Werkzeug} from './dienst'
import type {Verbindung} from './verbindungen'

const JETZT = Date.UTC(2026, 11, 26, 12)
const basis = (): Verbindung => ({
  id: 'v1',
  name: 'Hopp',
  dienstPriv: '01'.repeat(32),
  appPub: 'ab'.repeat(32),
  relay: 'wss://x',
  limitMonatSats: 5000,
  limitZahlungSats: 1000,
  angelegt: JETZT,
  monat: '2026-12',
  ausgegebenMsat: 0,
  beantwortet: {}
})
const PRE = 'cd'.repeat(32)
const werkzeug = (ergebnis: Ergebnis, gebuehrMsat = 1000) => {
  const gespeichert: Verbindung[] = []
  let gezahlt = 0
  const w: Werkzeug = {
    guthabenMsat: () => 21_000,
    vorbereite: (_r, betrag) => ({msat: betrag ?? 100_000, gebuehrMsat}),
    zahle: async () => {
      gezahlt++
      // vor dem Versuch muss die Abbuchung schon gespeichert sein
      expect(gespeichert.at(-1)!.ausgegebenMsat).toBeGreaterThan(0)
      return ergebnis
    },
    speichere: v => void gespeichert.push(v)
  }
  return {w, gespeichert, gezahlt: () => gezahlt}
}
const frage = (inhalt: object, id = 'e1', alter = 0) => ({
  id,
  created_at: Math.floor(JETZT / 1000) - alter,
  inhalt: JSON.stringify(inhalt)
})
const zahl = (amount?: number) => ({
  method: 'pay_invoice',
  params: {invoice: 'lnbc1x', amount}
})

describe('NWC-Dienst', () => {
  it('get_info und get_balance', async () => {
    const {w} = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const i = await bearbeite(frage({method: 'get_info'}), basis(), w, JETZT)
    expect(i!.antwort.result!.methods).toEqual([
      'pay_invoice',
      'get_balance',
      'get_info'
    ])
    const b = await bearbeite(
      frage({method: 'get_balance'}, 'e2'),
      basis(),
      w,
      JETZT
    )
    expect(b!.antwort.result).toEqual({balance: 21_000})
  })
  it('erste Anfrage der App löscht den aufgehobenen Link', async () => {
    const {w, gespeichert} = werkzeug({ok: false, klar: true, text: ''})
    const v = {...basis(), link: 'nostr+walletconnect://x'}
    await bearbeite(frage({method: 'get_info'}, 'alt', 500), v, w, JETZT)
    expect(gespeichert).toHaveLength(0)
    await bearbeite(frage({method: 'get_info'}), v, w, JETZT)
    expect(JSON.stringify(gespeichert.at(-1))).not.toContain('walletconnect')
  })

  it('zahlt mit Preimage und bucht die echte Gebühr', async () => {
    const {w} = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const r = await bearbeite(frage(zahl()), basis(), w, JETZT)
    expect(r!.antwort).toEqual({
      result_type: 'pay_invoice',
      result: {preimage: PRE, fees_paid: 0}
    })
    expect(r!.verbindung.ausgegebenMsat).toBe(100_000)
  })
  it('dieselbe Anfrage zweimal zahlt nur einmal', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const r = await bearbeite(frage(zahl()), basis(), t.w, JETZT)
    const r2 = await bearbeite(frage(zahl()), r!.verbindung, t.w, JETZT)
    expect(t.gezahlt()).toBe(1)
    expect(r2!.antwort).toEqual(r!.antwort)
  })
  it('mitten in der Zahlung neu geladen: dieselbe Anfrage zahlt nicht noch einmal', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    await bearbeite(frage(zahl()), basis(), t.w, JETZT)
    // Stand der Platte vom Moment vor der Zahlung
    const r = await bearbeite(frage(zahl()), t.gespeichert[0], t.w, JETZT)
    expect(t.gezahlt()).toBe(1)
    expect(r!.antwort.error?.code).toBe('OTHER')
    expect(r!.verbindung.ausgegebenMsat).toBe(101_000)
  })
  it('zu alte Anfrage bleibt unbeantwortet', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    expect(
      await bearbeite(frage(zahl(), 'alt', 600), basis(), t.w, JETZT)
    ).toBeNull()
    expect(t.gezahlt()).toBe(0)
  })
  it('Limits samt Gebühr', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const je = await bearbeite(frage(zahl(1_001_000)), basis(), t.w, JETZT)
    expect(je!.antwort.error!.code).toBe('QUOTA_EXCEEDED')
    // 4.950 ausgegeben + 50 Sats + 1 Sat Gebühr > 5.000
    const voll = {...basis(), ausgegebenMsat: 4_950_000}
    const m = await bearbeite(frage(zahl(50_000), 'e2'), voll, t.w, JETZT)
    expect(m!.antwort.error!.code).toBe('QUOTA_EXCEEDED')
    expect(t.gezahlt()).toBe(0)
  })
  it('neuer Monat beginnt bei null', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const nov = {...basis(), monat: '2026-11', ausgegebenMsat: 5_000_000}
    const r = await bearbeite(frage(zahl()), nov, t.w, JETZT)
    expect(r!.antwort.result).toBeDefined()
    expect(r!.verbindung.ausgegebenMsat).toBe(100_000)
  })
  it('klar gescheitert: Limit zurück · unklar: bleibt abgebucht', async () => {
    const klar = werkzeug({ok: false, klar: true, text: 'Stelle lehnt ab'})
    const a = await bearbeite(frage(zahl()), basis(), klar.w, JETZT)
    expect(a!.antwort.error!.code).toBe('PAYMENT_FAILED')
    expect(a!.verbindung.ausgegebenMsat).toBe(0)
    const unklar = werkzeug({ok: false, klar: false, text: 'keine Antwort'})
    const b = await bearbeite(frage(zahl()), basis(), unklar.w, JETZT)
    expect(b!.antwort.error!.code).toBe('OTHER')
    expect(b!.antwort.error!.message).toMatch(/unterwegs/)
    expect(b!.verbindung.ausgegebenMsat).toBe(101_000)
  })
  it('ohne gültiges Preimage kein Erfolg', async () => {
    const t = werkzeug({ok: true, preimage: '', gebuehrMsat: 0})
    const r = await bearbeite(frage(zahl()), basis(), t.w, JETZT)
    expect(r!.antwort.error!.code).toBe('OTHER')
  })
  it('widerrufen und Unbekanntes', async () => {
    const t = werkzeug({ok: true, preimage: PRE, gebuehrMsat: 0})
    const w = await bearbeite(
      frage(zahl()),
      {...basis(), widerrufen: JETZT},
      t.w,
      JETZT
    )
    expect(w!.antwort.error!.code).toBe('UNAUTHORIZED')
    const u = await bearbeite(
      frage({method: 'make_invoice'}, 'e2'),
      basis(),
      t.w,
      JETZT
    )
    expect(u!.antwort.error!.code).toBe('NOT_IMPLEMENTED')
    expect(t.gezahlt()).toBe(0)
  })
})
