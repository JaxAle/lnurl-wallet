// Eingänge einer eigenen Lightning-Adresse abholen — für den Adressdialog und die Empfangen-Seite
// (Gerhard, 2026-12-08: der Knopf lag drei Ebenen tief unter Einstellungen → Ausgabestellen).
import {runAddressScan} from '../addressRecovery'
import type {AddressScanWalletOps} from '../addressRecovery'
import type {RegisteredAddress} from '../addressRegistry'
import {notify, NotifyKind} from '../helpers'
import {serverOf, toBech32Lnurl} from '../lnurlcash'
import type {Bearer} from '../storage'

export const adresseText = (a: RegisteredAddress): string =>
  `${a.username}@${serverOf(a.server)}`

// was in den QR kommt: der LNURL-Zahlungscode der Adresse (LUD-16 → LUD-06), den Zeus, Phoenix und das
// Original lesen; die Adresse als Text steht daneben
export const adresseLnurl = (a: RegisteredAddress): string =>
  toBech32Lnurl(
    new URL(
      `/.well-known/lnurlp/${encodeURIComponent(a.username)}`,
      a.server
    ).toString()
  )

export const holeEingaenge = async (
  a: RegisteredAddress,
  bearers: Bearer[],
  wallet: AddressScanWalletOps
): Promise<void> => {
  const r = await runAddressScan(a.server, a.username, bearers, wallet, {
    startIndex: a.nextScanIndex ?? 0
  })
  if (r.error) notify(r.error, NotifyKind.ERROR)
  else if (r.recovered.length === 0)
    notify('Nichts Neues angekommen.', NotifyKind.SUCCESS)
  else
    notify(
      `${r.recovered.length} ${r.recovered.length === 1 ? 'Schein' : 'Scheine'} abgeholt, zusammen ${(
        r.recovered.reduce((s, n) => s + n.amount, 0) / 1000
      ).toLocaleString('de-DE')} Sats.`,
      NotifyKind.SUCCESS
    )
}
