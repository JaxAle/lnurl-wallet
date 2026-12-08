// Falsche Adresse in der Wallet (Fork, 2026-12-08): statt der nackten Zeile „Page not found“ im Röhren-Stil.
import type {Component} from 'solid-js'
import {A} from '@solidjs/router'

import './roehren.css'

const NichtGefunden: Component = () => (
  <div class="page rz-empfangen">
    <div class="rz-seitenkopf">
      <A href="/wallet" class="rz-zurueck" aria-label="Zurück zur Wallet">
        ‹
      </A>
      <h2>Diese Seite gibt es nicht</h2>
    </div>
    <p class="rz-hinweis">
      Der Link führt in die Wallet, aber an keine bekannte Stelle — vielleicht
      ist er unvollständig oder stammt aus einer anderen Fassung.
    </p>
    <A href="/wallet" class="rz-knopf an rz-weiter rz-link-knopf">
      <span class="lbl">Zur Wallet</span>
    </A>
  </div>
)

export default NichtGefunden
