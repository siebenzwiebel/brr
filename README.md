# Scheiben-Spektrum

Statische Webapp, die das Spektrum eines Raum-Mics live anzeigt, Anschläge
automatisch erkennt und das eingefrorene Spektrum mit einer Bibliothek von
Referenz-„Scheiben" abgleicht.

## Funktionen

- **Live-FFT** (log-Frequenzachse, dB-Skala) und scrollender **Wasserfall**
- **Onset-Erkennung** per Spectral-Flux mit adaptivem Schwellwert
- **Eingefrorenes Spektrum** mit markierten Top-Resonanzpeaks
- **Template-Bibliothek**: mitgelieferte Demo-Spektren plus eigene Aufnahmen
  (lokal im Browser via `localStorage`); Export/Import als JSON
- **Zwei Match-Methoden parallel:**
  - **Peak-Abgleich** in Cent-Distanz über die Top-Resonanzen
    (amplituden­gewichtet, symmetrisch)
  - **Kosinus-Ähnlichkeit** der L2-normierten Log-Spektren

## Hosten

GitHub Pages: einfach den Branch als Source freigeben, die App lädt direkt
`index.html`. Es gibt keinen Build-Schritt; nur statische ES-Module.

## Bedienung

1. „Mikrofon starten" klicken, Browser-Permission erlauben.
2. Scheibe anschlagen — das Spektrum unten friert ein, Peaks werden markiert,
   die Match-Tabelle aktualisiert sich.
3. Eigene Scheiben einlernen: Name eingeben, „Aufnehmen" klicken, dann
   anschlagen — der nächste erkannte Anschlag wird als Template gespeichert.

## Hinweise

- Die mitgelieferten Defaults (Kreis/Quadrat/Stern/Dreieck) sind nur Demo-
  Konstellationen, keine echten Messdaten. Für brauchbare Treffer eigene
  Templates aufnehmen.
- Konsistente Anschlagsstelle, Anschlagsstärke und Mic-Distanz erhöhen die
  Trefferquote deutlich — insbesondere für die Kosinus-Methode.
