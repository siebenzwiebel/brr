# Scheiben-Spektrum

Statische Web-App für die Live-Erfassung und das Fingerprinting akustischer
Resonanzen — gedacht für die Idee „Scheibe auf Stift anschnippen und am
Spektrum erkennen, welche es war".

## Features

- **Live-FFT** auf log-Frequenzachse plus **Wasserfall** (`getImageData`-basiert,
  Hi-DPI-scharf)
- **Onset-Erkennung** auf √Power-Spectral-Flux mit Welford-Running-Stats; das
  Trigger-Fenster sucht den Peak-Flux-Frame statt blind über mehrere Frames
  zu mitteln
- **Audition**: der Anschlag wird aus einem Ring-Puffer der letzten Sekunden
  rekonstruiert und kann per Knopfdruck noch einmal abgespielt werden
- **Template-Bibliothek** mit eigenen Aufnahmen, lokal im Browser
  (`localStorage`); Import/Export mit voller Validierung
- **Match-Engine** mit zwei Scores nebeneinander:
  - **Peaks**: Top-Resonanzen, symmetrischer NN-Match in Cent-Distanz
    (musikalisch-log), amplitudengewichtet mit log-amp-Toleranz
  - **Spektrum**: Whitened Log-Magnitude (lokale-Median-Subtraktion + L2),
    Cosinus mit ±100 Cent Cross-Correlation für robuste Treffer trotz kleiner
    Stimmungs­drifts
- "Kein guter Treffer"-Banner unterhalb der Schwelle, mit klarer Visualisierung

## Hosten

GitHub Pages: Branch als Source freigeben, Folder `/`. Kein Build-Schritt,
nur statische ES-Module. `.nojekyll` ist enthalten.

## Bedienung

1. **Mikrofon starten** klicken, Browser-Permission erlauben.
2. Scheibe anschlagen. Der Anschlag wird automatisch erkannt, das eingefrorene
   Spektrum erscheint zusammen mit der Match-Tabelle.
3. **Speichern** (mit Name) legt den Anschlag als Template in der Bibliothek
   ab. **Anhören** spielt den Audio-Snapshot. **Verwerfen** löscht nur die
   Anzeige — wird auch durch den nächsten Anschlag automatisch ersetzt.
4. Bibliothek kann jederzeit per **Export JSON** gesichert werden.

## Konsistenz beim Aufnehmen

Für brauchbare Treffer:

- gleichbleibender Anschlagspunkt &amp; -härte
- konstante Distanz zum Mikrofon
- ruhige Umgebung (Lüfter, Stimmen drücken den Flux-Baseline hoch)
- bei langen Sessions mehrere Aufnahmen pro Scheibe einlernen — die App
  matcht gegen alle Templates

## Match-Schwellen

- ≥ 70 % kombiniert (60 % Spektrum + 40 % Peaks) → "Treffer"
- 45–70 % → "wahrscheinlich"
- &lt; 45 % → "kein guter Treffer"
