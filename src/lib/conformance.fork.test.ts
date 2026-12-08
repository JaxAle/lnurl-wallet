// Fork (2026-11-18): der Fork gegen dnis Mock-Mint aus lnurlcash-conformance (dni: „an das Conformance-Repo
// muss sich der Bot halten“). Das Paket liegt neben dem Fork, nicht in ihm (PROJEKTE/lnurlcash-wallet/conformance,
// npm install --ignore-scripts); fehlt es — etwa auf GitHub —, wird hier alles übersprungen.
import {existsSync, readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {bytesToHex, randomBytes} from '@noble/hashes/utils.js'

import {isCs1WithAmount} from './recoverableNotes'
import {noteCertificateTime, verifyNoteSignature} from './signature'
import {
  fetchNoteInfo,
  meltNote,
  mergeNotes,
  rotateNote,
  splitNote
} from './request'
import {bekannteRunde, vergissRunden} from './runde'
import {schnorr} from '@noble/curves/secp256k1.js'
import {encodeCk1} from './recoverableNotes'
import {signNoteOwnership} from './signature'
import {configurePubkeySecretProvider} from './secrets'
import {
  fetchInvoiceVerification,
  fetchPayRequest,
  requestInvoice
} from './mintRequest'
import {hashK1} from './signature'
import {noteRef} from './spend'
import {
  decodeBolt11AmountMsat,
  decodeBolt11PaymentHash,
  isBolt11Invoice,
  isPreimage,
  sameInvoice
} from './bolt11'
import {
  buildNoteUrl,
  fromBech32Lnurl,
  isAllowedServiceUrl,
  resolveLnurlInput,
  resolveMintInput,
  resolveNoteInput,
  toBech32Lnurl,
  fromLud17,
  withNewK1,
  withoutK1
} from './urls'
import {applyMintFee, grossUpForMintFee, parseMintFee} from './fees'
import {HDKey} from '@scure/bip32'
import {lnurlFetch} from './net'
import {scanForAddressNotes} from './addresses'
import {
  anteilKnoten,
  anteilScheinGeheimnis,
  anteilScheinQ,
  anteilVon,
  fragAnteil,
  freierAnteil,
  gibAdresseFrei,
  meldeAdresseAn,
  stellenWurzel,
  zieheAdresseUm
} from './anteile'
import {
  canPayInternally,
  isRegisteredAddress,
  payAddressInternally,
  sendNoteInternally
} from './internalTransfer'

const MOCK_NEU = fileURLToPath(
  new URL(
    '../../../conformance/node_modules/lnurlcash-conformance-019/mock-mint/index.mjs',
    import.meta.url
  )
)
const da_neu = existsSync(MOCK_NEU)

const MOCK = fileURLToPath(
  new URL(
    '../../../conformance/node_modules/lnurlcash-conformance/mock-mint/index.mjs',
    import.meta.url
  )
)
const da = existsSync(MOCK)

type Mint = {
  url: string
  state: {
    creditNote(k1: string, msat: number): string | undefined
    failMelt(k1: string): void
    settleMelt(k1: string): void
  }
  close(): Promise<void>
}

const starte = async (opts: object): Promise<Mint> => {
  const {createMockMint} = await import(/* @vite-ignore */ MOCK)
  return createMockMint(opts)
}

describe.skipIf(!da)('Mock-Mint (Conformance)', () => {
  const faelle: [string, object][] = [
    ['v0.17', {}],
    ['heute (65-Byte-Zertifikat)', {certificateTime: 'none'}]
  ]
  for (const [name, opts] of faelle) {
    describe(name, () => {
      let mint: Mint
      beforeAll(async () => {
        mint = await starte(opts)
      })
      afterAll(async () => mint?.close())

      it('Zertifikat der Stelle', () => {
        const k1 = bytesToHex(randomBytes(32))
        const c = mint.state.creditNote(k1, 21_000)
        const key = (mint.state as any).pubkey
        expect(isCs1WithAmount(c ?? '')).toBe(true)
        // Mock-Mint unterschreibt mit Domain (mit oder ohne Zeit) — nur mit Schein-Adresse prüfbar
        expect(verifyNoteSignature(k1, 21_000, c ?? '', key, mint.url)).toBe(
          true
        )
        expect(verifyNoteSignature(k1, 21_000, c ?? '', key)).toBe(false)
      })

      it('Nachfrage und Erneuern', async () => {
        const k1 = bytesToHex(randomBytes(32))
        mint.state.creditNote(k1, 21_000)
        const url = `${mint.url}/w?k1=${k1}&amount=21000`
        const info = await fetchNoteInfo(url)
        console.log(name, 'info.c =', info.c ?? '(fehlt)')
        let ergebnis: unknown
        try {
          ergebnis = await rotateNote(info.callback, k1)
        } catch (e) {
          ergebnis = `${(e as Error).name}: ${(e as Error).message}`
        }
        console.log(name, 'rotate:', JSON.stringify(ergebnis))
        expect(info.maxWithdrawable).toBe(21_000)
      })
    })
  }

  describe('Bezahlen (v0.17)', () => {
    let mint: Mint
    beforeAll(async () => {
      mint = await starte({})
    })
    afterAll(async () => mint?.close())

    const rechnung = async (msat: number) => {
      const h = bytesToHex(randomBytes(32))
      const r = await fetch(`${mint.url}/p/cb?amount=${msat}&comment=${h}`)
      return ((await r.json()) as {pr: string}).pr
    }

    for (const ausgang of ['scheitert', 'geht durch'] as const) {
      it(`Zahlung ${ausgang}: was Nachweis und Nachfrage sagen`, async () => {
        const k1 = bytesToHex(randomBytes(32))
        mint.state.creditNote(k1, 21_000)
        const url = `${mint.url}/w?k1=${k1}&amount=21000`
        const info = await fetchNoteInfo(url)
        const pr = await rechnung(21_000)
        const m = await meltNote(info.callback, k1, pr)
        const lies = async () => {
          let v: unknown, n: unknown
          try {
            v = await fetchInvoiceVerification(m.verify!)
          } catch (e) {
            v = `${(e as Error).name}: ${(e as Error).message}`
          }
          try {
            n = (await fetchNoteInfo(url)).maxWithdrawable
          } catch (e) {
            n = (e as Error).name
          }
          return {v, n}
        }
        console.log(ausgang, 'unterwegs:', JSON.stringify(await lies()))
        if (ausgang === 'scheitert') mint.state.failMelt(k1)
        else mint.state.settleMelt(k1)
        console.log(ausgang, 'danach:', JSON.stringify(await lies()))
        expect(m.verify).toBeTruthy()
      })
    }
  })
})

// Fork (2026-12-07): beide Runden — alt (Conformance 0.17, wie lnurl.21linz.at) und neu (0.19, wie mint.600.wtf):
// nachfragen, erneuern, teilen, zusammenlegen; Wert und Runde der Stelle geprüft, nicht nur geloggt.
describe.skipIf(!da || !da_neu)('Tauschen in beiden Runden', () => {
  for (const [name, pfad] of [
    ['alte Runde (0.17)', MOCK],
    ['neue Runde (0.19)', MOCK_NEU]
  ] as const) {
    it(`${name}: nachfragen, erneuern, teilen, zusammenlegen`, async () => {
      vergissRunden()
      const {createMockMint} = await import(/* @vite-ignore */ pfad)
      const mint: Mint = await createMockMint({})
      try {
        const k1 = bytesToHex(randomBytes(32))
        mint.state.creditNote(k1, 21_000)
        const url = `${mint.url}/w?k1=${k1}&amount=21000`
        const info = await fetchNoteInfo(url)
        expect(info.maxWithdrawable).toBe(21_000)
        expect(bekannteRunde(url)).toBe(name.startsWith('neu') ? 'neu' : 'alt')

        const neu = await rotateNote(info.callback, k1)
        expect(
          (await fetchNoteInfo(`${mint.url}/w?k1=${neu.k1}`)).maxWithdrawable
        ).toBe(21_000)
        // Zertifikat des neuen Scheins: mit Zeit (69 Bytes), über die Domain — offline prüfbar
        const key = (mint.state as any).pubkey
        expect(neu.signature).toBeTruthy()
        expect(noteCertificateTime(neu.signature!)).not.toBeNull()
        expect(
          verifyNoteSignature(neu.k1, 21_000, neu.signature!, key, mint.url)
        ).toBe(true)
        expect(verifyNoteSignature(neu.k1, 21_000, neu.signature!, key)).toBe(
          false
        )
        expect(
          verifyNoteSignature(
            neu.k1,
            21_000,
            neu.signature!,
            key,
            'https://fremde.stelle'
          )
        ).toBe(false)
        expect(
          verifyNoteSignature(neu.k1, 20_000, neu.signature!, key, mint.url)
        ).toBe(false)

        const teil = await splitNote(info.callback, [neu.k1], 8_000)
        expect(
          (await fetchNoteInfo(`${mint.url}/w?k1=${teil.k1}`)).maxWithdrawable
        ).toBe(8_000)
        expect(
          (await fetchNoteInfo(`${mint.url}/w?k1=${teil.change}`))
            .maxWithdrawable
        ).toBe(13_000)

        const eins = await mergeNotes(info.callback, [teil.k1, teil.change])
        expect(
          (await fetchNoteInfo(`${mint.url}/w?k1=${eins.k1}`)).maxWithdrawable
        ).toBe(21_000)
      } finally {
        await mint.close()
      }
    })
  }
})

// Scheine aus den zwölf Wörtern werden über einen Schlüssel ausgegeben (ck1). Die neue Runde bindet die
// Ausgabe-Unterschrift an die Domain — prüfen, ob der Fork solche Scheine dort erneuern kann.
describe.skipIf(!da || !da_neu)(
  'Schlüssel-Scheine (ck1) in beiden Runden',
  () => {
    const ck1Fuer = (domain: string) => {
      const sk = schnorr.utils.randomSecretKey()
      const o = signNoteOwnership(sk, domain)
      return encodeCk1(o.pubkeyXOnly, o.signature)
    }
    for (const [name, pfad] of [
      ['alte Runde (0.17)', MOCK],
      ['neue Runde (0.19)', MOCK_NEU]
    ] as const) {
      it(`${name}: ck1 nachfragen und erneuern`, async () => {
        vergissRunden()
        const {createMockMint} = await import(/* @vite-ignore */ pfad)
        const mint: Mint = await createMockMint({})
        const domain = new URL(mint.url).hostname
        configurePubkeySecretProvider(() => ck1Fuer(domain))
        try {
          const k1 = ck1Fuer(domain)
          mint.state.creditNote(k1, 21_000)
          const url = `${mint.url}/w?k1=${k1}&amount=21000`
          const info = await fetchNoteInfo(url)
          expect(info.maxWithdrawable).toBe(21_000)
          let ergebnis: unknown
          try {
            const neu = await rotateNote(info.callback, k1)
            ergebnis = (await fetchNoteInfo(`${mint.url}/w?k1=${neu.k1}`))
              .maxWithdrawable
          } catch (e) {
            ergebnis = `${(e as Error).name}: ${(e as Error).message}`
          }
          console.log(name, 'ck1 erneuert:', ergebnis)
          expect(ergebnis).toBe(21_000)
        } finally {
          configurePubkeySecretProvider(() => null)
          await mint.close()
        }
      })
    }
  }
)

// Vektoren: jede Art zählt bestanden/gesamt und nennt die ersten Abweichungen (Bestandsaufnahme, kein Urteil)
const VEKT = fileURLToPath(
  new URL(
    '../../../conformance/node_modules/lnurlcash-conformance/vectors/',
    import.meta.url
  )
)
const lade = (f: string) => JSON.parse(readFileSync(VEKT + f + '.json', 'utf8'))
const gleich = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b)
const sicher = (f: () => unknown) => {
  try {
    return f()
  } catch (e) {
    return `Fehler: ${(e as Error).message}`
  }
}

describe.skipIf(!da)('Conformance-Vektoren', () => {
  const art = (
    name: string,
    faelle: any[],
    pruefe: (c: any) => [unknown, unknown]
  ) =>
    it(name, () => {
      const ab = faelle
        .map(c => ({c, r: pruefe(c)}))
        .filter(({r}) => !gleich(r[0], r[1]))
      console.log(
        `VEKTOR ${name}: ${faelle.length - ab.length}/${faelle.length}`
      )
      for (const {c, r} of ab.slice(0, 4))
        console.log(
          `  ✗ ${name}: ${JSON.stringify(r[0])} ≠ ${JSON.stringify(r[1])} · ${c.why ?? JSON.stringify(c).slice(0, 140)}`
        )
    })
  const b = da ? lade('bolt11') : {}
  art('bolt11.decodeAmountMsat', b.decodeAmountMsat ?? [], c => [
    sicher(() => decodeBolt11AmountMsat(c.pr)),
    c.expect
  ])
  art('bolt11.isInvoice', b.isInvoice ?? [], c => [
    sicher(() => isBolt11Invoice(c.pr)),
    c.expect
  ])
  art('bolt11.sameInvoice', b.sameInvoice ?? [], c => [
    sicher(() => sameInvoice(c.a, c.b)),
    c.expect
  ])
  art('bolt11.isPreimage', b.isPreimage ?? [], c => [
    sicher(() => isPreimage(c.value)),
    c.expect
  ])
  const e = da ? lade('bech32') : {}
  art('bech32.encode', e.encode ?? [], c => [
    sicher(() => toBech32Lnurl(c.url).toUpperCase()),
    c.lnurl.toUpperCase()
  ])
  art('bech32.decodeInvalid', e.decodeInvalid ?? [], c => [
    sicher(() => fromBech32Lnurl(c.input)),
    null
  ])
  const u = da ? lade('url-admission') : {}
  art('url.allowed', u.allowed ?? [], c => [
    sicher(() => isAllowedServiceUrl(c)),
    true
  ])
  art('url.rejected', u.rejected ?? [], c => [
    sicher(() => isAllowedServiceUrl(c.url)),
    false
  ])
  const i = da ? lade('input-resolution') : {}
  art('input.lnurl', i.lnurl ?? [], c => [
    sicher(() => resolveLnurlInput(c.input) ?? null),
    c.expect ?? null
  ])
  art('input.mint', i.mint ?? [], c => [
    sicher(() => resolveMintInput(c.input) ?? null),
    c.expect ?? null
  ])
  art('input.note', i.note ?? [], c => [
    sicher(() => resolveNoteInput(c.input) ?? null),
    c.expect ?? null
  ])
  const n = da ? lade('note-url') : {}
  art('noteUrl.build', n.build ?? [], c => [
    sicher(() => buildNoteUrl(c.withdrawLink, c.k1, c.amountMsat ?? undefined)),
    c.expect
  ])
  art('noteUrl.withNewK1', n.withNewK1 ?? [], c => [
    sicher(() =>
      withNewK1(c.url, c.k1, c.amountMsat, c.signature ?? undefined)
    ),
    c.expect
  ])
  art('noteUrl.withoutK1', n.withoutK1 ?? [], c => [
    sicher(() => withoutK1(c.url, c.amountMsat, c.signature ?? undefined)),
    c.expect
  ])
  const f = da ? lade('fees') : {}
  art('fees.parse', f.parse ?? [], c => {
    const r: any = sicher(() => parseMintFee(c.metadata))
    const x = c.expect
    return [
      r && typeof r === 'object'
        ? {
            baseFeeMsat: r.baseFeeMsat,
            feePpm: r.feePpm,
            ...(x && 'addressFeeMsat' in x
              ? {addressFeeMsat: r.addressFeeMsat ?? null}
              : {})
          }
        : r,
      x
    ]
  })
  art('fees.apply', f.apply ?? [], c => [
    sicher(() => applyMintFee(c.grossMsat, c.fee)),
    c.expect
  ])
  art('fees.grossUp', f.grossUp ?? [], c => [
    sicher(() => grossUpForMintFee(c.netMsat, c.fee)),
    c.expect
  ])
})

// Aufladen (Fork, 2026-12-07): payRequest lesen (Gebühr, Schlüssel, Abhebe-Link), Rechnung mit Ausgabe
// anfordern, bezahlt melden lassen, Schein nachfragen — mit Gebühr 1 Sat + 1 %, in beiden Runden.
describe.skipIf(!da || !da_neu)('Aufladen in beiden Runden', () => {
  for (const [name, pfad] of [
    ['alte Runde (0.17)', MOCK],
    ['neue Runde (0.19)', MOCK_NEU]
  ] as const) {
    for (const form of ['Kurzform h', 'cp1'] as const)
      it(`${name}: aufladen mit ${form}`, async () => {
        vergissRunden()
        const {createMockMint} = await import(/* @vite-ignore */ pfad)
        const mint: Mint = await createMockMint({
          baseFeeMsat: 1000,
          feePpm: 10_000
        })
        try {
          const info = await fetchPayRequest(
            `${mint.url}/.well-known/lnurlp/mint`
          )
          expect(info.withdrawLink).toBeTruthy()
          expect(info.mintPubkey).toBe((mint.state as any).pubkey)
          expect(info.mintFee).toEqual({baseFeeMsat: 1000, feePpm: 10_000})
          const netto = 21_000
          const brutto = grossUpForMintFee(netto, info.mintFee!)
          expect(applyMintFee(brutto, info.mintFee!)).toBeGreaterThanOrEqual(
            netto
          )

          const k1 = bytesToHex(randomBytes(32))
          const h = hashK1(k1)
          const r =
            form === 'cp1'
              ? await requestInvoice(info, brutto, noteRef(h))
              : await requestInvoice(info, brutto, h, true)
          expect(decodeBolt11AmountMsat(r.pr)).toBe(brutto)
          if (name.startsWith('neu'))
            expect(r.creditMsat).toBe(applyMintFee(brutto, info.mintFee!))

          ;(mint.state as any).settle(decodeBolt11PaymentHash(r.pr))
          if (r.verify)
            expect((await fetchInvoiceVerification(r.verify)).settled).toBe(
              true
            )
          const schein = await fetchNoteInfo(
            buildNoteUrl(info.withdrawLink!, k1, netto)
          )
          expect(schein.maxWithdrawable).toBe(
            applyMintFee(brutto, info.mintFee!)
          )
          if (schein.c)
            expect(
              verifyNoteSignature(
                k1,
                schein.maxWithdrawable,
                schein.c,
                info.mintPubkey!,
                info.withdrawLink
              )
            ).toBe(true)
        } finally {
          await mint.close()
        }
      })
  }
})

describe.skipIf(!da_neu)(
  'Aufladen: Stelle nennt weniger als ihre Gebühren',
  () => {
    it('neue Runde: Rechnung wird abgelehnt, bevor bezahlt wird', async () => {
      vergissRunden()
      const {createMockMint} = await import(/* @vite-ignore */ MOCK_NEU)
      const mint: Mint = await createMockMint({
        baseFeeMsat: 1000,
        feePpm: 10_000,
        extraFeeMsat: 500
      })
      try {
        const info = await fetchPayRequest(
          `${mint.url}/.well-known/lnurlp/mint`
        )
        const brutto = grossUpForMintFee(21_000, info.mintFee!)
        await expect(
          requestInvoice(
            info,
            brutto,
            hashK1(bytesToHex(randomBytes(32))),
            true
          )
        ).rejects.toThrow(/less than its advertised fees/)
      } finally {
        await mint.close()
      }
    })
  }
)

// Interne Überweisung der neuen Runde (LUD-26, Original v0.22): ein ganzer Schein per POST an den Callback
// der registrierten Adresse; Teilbetrag und mehrere Scheine erst teilen bzw. zusammenlegen.
describe.skipIf(!da_neu)(
  'Interne Überweisung an eine Adresse (neue Runde)',
  () => {
    const gutgeschrieben = (mint: Mint, msat: number): number =>
      [...((mint.state as any).notes as Map<string, any>).values()].filter(
        n => n.state === 'outstanding' && n.amountMsat === msat
      ).length

    it('ganzer Schein, Teilbetrag, zwei Scheine; mint@ ist keine Adresse', async () => {
      vergissRunden()
      const {createMockMint} = await import(/* @vite-ignore */ MOCK_NEU)
      const mint: Mint = await createMockMint({registeredAddress: true})
      try {
        const adresse = await fetchPayRequest(
          `${mint.url}/.well-known/lnurlp/alice`
        )
        const mintAt = await fetchPayRequest(
          `${mint.url}/.well-known/lnurlp/mint`
        )
        const schein = (msat: number) => {
          const k1 = bytesToHex(randomBytes(32))
          mint.state.creditNote(k1, msat)
          return {k1, url: `${mint.url}/w?k1=${k1}&amount=${msat}`}
        }
        const a = schein(21_000)
        const info = await fetchNoteInfo(a.url)
        expect(isRegisteredAddress(adresse)).toBe(true)
        expect(canPayInternally(adresse, a.url)).toBe(true)
        expect(canPayInternally(mintAt, a.url)).toBe(false)
        expect(canPayInternally(adresse, 'https://fremde.stelle/w?k1=00')).toBe(
          false
        )

        // ganzer Schein
        const vorher = gutgeschrieben(mint, 21_000)
        const r1 = await payAddressInternally(
          adresse,
          a.url,
          info.callback,
          [a.k1],
          21_000,
          21_000
        )
        expect(r1).toEqual({paidMsat: 21_000})
        await expect(fetchNoteInfo(a.url)).rejects.toThrow()
        expect(gutgeschrieben(mint, 21_000)).toBe(vorher)

        // Teilbetrag: 8000 an alice, 13000 Wechselgeld
        const b = schein(21_000)
        const r2 = await payAddressInternally(
          adresse,
          b.url,
          info.callback,
          [b.k1],
          8_000,
          21_000
        )
        expect(r2.paidMsat).toBe(8_000)
        expect(
          (await fetchNoteInfo(`${mint.url}/w?k1=${r2.change}`)).maxWithdrawable
        ).toBe(13_000)
        expect(gutgeschrieben(mint, 8_000)).toBe(1)

        // zwei Scheine ganz
        const c = schein(5_000)
        const d = schein(6_000)
        const r3 = await payAddressInternally(
          adresse,
          c.url,
          info.callback,
          [c.k1, d.k1],
          11_000,
          11_000
        )
        expect(r3.paidMsat).toBe(11_000)
        expect(r3.change).toBeUndefined()
        expect(gutgeschrieben(mint, 11_000)).toBe(1)

        // derselbe Schein noch einmal: eine Wiederholung, OK ohne zweite Gutschrift
        await sendNoteInternally(adresse, a.url, a.k1, 21_000)
        expect(gutgeschrieben(mint, 21_000)).toBe(vorher)
        // ein unbekannter Schein wird abgelehnt
        await expect(
          sendNoteInternally(
            adresse,
            a.url,
            bytesToHex(randomBytes(32)),
            21_000
          )
        ).rejects.toThrow()
      } finally {
        await mint.close()
      }
    })
  }
)

// Adressen der neuen Runde (anteile.ts) gegen die Mock-Mint 0.19 mit Adressgebühr: anmelden (pr), Gebühr
// bezahlen, Zahlung empfangen, auf dem Anteil finden und ausgeben, mit npub umziehen, freigeben.
describe.skipIf(!da_neu)('Adresse anlegen (neue Runde)', () => {
  it('anmelden, empfangen, finden, ausgeben, umziehen, freigeben', async () => {
    vergissRunden()
    const {createMockMint} = await import(/* @vite-ignore */ MOCK_NEU)
    const mint: Mint = await createMockMint({addressFeeMsat: 21_000})
    const settle = (pr: string) =>
      (mint.state as any).settle(decodeBolt11PaymentHash(pr))
    try {
      const root = HDKey.fromMasterSeed(randomBytes(32)).derive("m/139'")
      const wurzel = stellenWurzel(root, mint.url)
      const n = await freierAnteil(mint.url, wurzel)
      expect(n).toBe(0)
      const k0 = anteilKnoten(wurzel, n)

      await expect(meldeAdresseAn(mint.url, 'deswüisegn', k0)).rejects.toThrow(
        /Umlaute/
      )
      const {pr} = await meldeAdresseAn(mint.url, 'bob', k0)
      expect(pr && decodeBolt11AmountMsat(pr)).toBe(21_000)
      // vor der Gebühr unbekannt, danach gilt sie; Wiederholung ohne pr
      await expect(
        fetchPayRequest(`${mint.url}/.well-known/lnurlp/bob`)
      ).rejects.toThrow()
      settle(pr!)
      expect(await meldeAdresseAn(mint.url, 'bob', k0)).toEqual({})
      expect(await fragAnteil(mint.url, anteilVon(k0))).toEqual({
        stand: 'angemeldet',
        name: 'bob'
      })

      // jemand zahlt 10 Sats an bob
      const bob = await fetchPayRequest(`${mint.url}/.well-known/lnurlp/bob`)
      expect(bob.withdrawLink).toBeTruthy()
      const rech = await lnurlFetch(`${bob.callback}?amount=10000`)
      settle(rech.pr)

      // finden und mit dem Schlüssel des Anteils ausgeben
      const withdrawUrl = fromLud17(bob.withdrawLink!)
      const funde = await scanForAddressNotes(
        withdrawUrl,
        i => anteilScheinQ(anteilVon(k0), i),
        0 as any,
        {gapLimit: 3}
      )
      expect(funde.map(f => [f.index, f.info.maxWithdrawable])).toEqual([
        [0, 10_000]
      ])
      const sk = anteilScheinGeheimnis(k0, 0)
      const o = signNoteOwnership(sk, withdrawUrl)
      const neu = await rotateNote(
        funde[0]!.info.callback,
        encodeCk1(o.pubkeyXOnly, o.signature)
      )
      expect(
        (await fetchNoteInfo(`${mint.url}/w?k1=${neu.k1}`)).maxWithdrawable
      ).toBe(10_000)
      // der ausgegebene Schein zählt nun als verbraucht, nicht als Fund
      expect(
        await scanForAddressNotes(
          withdrawUrl,
          i => anteilScheinQ(anteilVon(k0), i),
          0 as any,
          {gapLimit: 3}
        )
      ).toEqual([])

      // nachträglich ein npub: Umzug auf einen frischen Anteil, ohne Gebühr
      const k1 = anteilKnoten(wurzel, await freierAnteil(mint.url, wurzel, 1))
      await zieheAdresseUm(
        mint.url,
        'bob',
        k0,
        k1,
        'npub1x2z9n0u2t0kl5xsrqp3x6z0w3m7hcfk4n7a8a5yw3dw7n3dz4cqqsxvx4y'
      )
      expect(await fragAnteil(mint.url, anteilVon(k1))).toEqual({
        stand: 'angemeldet',
        name: 'bob'
      })
      expect(await fragAnteil(mint.url, anteilVon(k0))).toEqual({
        stand: 'verbraucht'
      })

      // freigeben: Name weg, Anteil bleibt verbraucht
      await gibAdresseFrei(mint.url, 'bob', k1)
      await expect(
        fetchPayRequest(`${mint.url}/.well-known/lnurlp/bob`)
      ).rejects.toThrow()
      expect(await freierAnteil(mint.url, wurzel)).toBe(2)
    } finally {
      await mint.close()
    }
  })
})
