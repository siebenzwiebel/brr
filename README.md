# Scheiben-Spektrum

Statische Web-App für die Live-Erfassung und das Fingerprinting akustischer
Resonanzen — gedacht für die Idee „Scheibe auf Stift anschnippen und am
Spektrum erkennen, welche es war".

## Modi

- **Einlernen.** Jeder erkannte Anschlag landet im „Letzter Anschlag"-Panel
  mit Save-Form. Entweder als neue Scheibe anlegen oder als zusätzlicher
  *Take* zu einer bereits existierenden Scheibe speichern.
- **Erkennen.** Save-Form wird ausgeblendet, stattdessen erscheint der
  **Session-Verlauf**. Jeder Hit wird automatisch geloggt mit Zeitstempel,
  bester Match-Scheibe und Score. Klick auf einen Eintrag holt ihn zurück
  ins Anschlag-Panel.

## Features

- **Live-FFT** auf log-Frequenzachse, **Wasserfall** (echte viridis-LUT,
  Hi-DPI-scharf via `putImageData`)
- **Flux-Meter** unter dem Live-Spektrum: aktueller Flux, Baseline, Schwelle
- **Onset-Erkennung** auf √Power-Spectral-Flux mit Welford-Running-Stats;
  Trigger-Fenster sucht den Peak-Flux-Frame statt zu mitteln
- **Ruhe-Kalibrierung 3s**: re-seedet die Baseline-Statistik bei aktivem Mic
- **Audition**: Ring-Puffer der letzten Sekunden, Anschlag kann abgespielt
  werden
- **Match-Hero** über dem Layout: zeigt den Top-Treffer groß und farbcodiert
  (gut / wahrscheinlich / kein guter Treffer)
- **Match-Engine** aggregiert pro Scheibe über alle Takes (best-of):
  - **Peaks**: Top-Resonanzen, NN-Match in Cent-Distanz, log-amp-toleriert
  - **Spektrum**: Whitened Log-Magnitude + ±100 Cent Cross-Correlation
  - **Combined-Score** = 0.6 Spektrum + 0.4 Peaks
- **Bibliothek**: Discs mit Foto, Notizen, Class-Tag, mehreren Takes;
  Inline-Rename, Take-Liste, Suche, Hi-DPI-Foto-Thumbnails
- **Wake-Lock** auf Mobile, damit das Screen während einer Session nicht
  einschläft

## Datenmodell

Storage v3 (`localStorage` Key `brr.discs.v3`):

```
{
  version: 3,
  discs: [
    {
      id, name, classTag, notes, photo (data-URL|null), createdAt,
      takes: [
        { id, createdAt, sampleRate, peaks: [{freq, ampLin, dbProm}], whitened: Float32(256) }
      ]
    }
  ]
}
```

Automatische Migration von `brr.templates.v2` (jeder flache Template-Eintrag
wird zu einer Scheibe mit einem Take). Beim Import wird sowohl v3 als auch v2
akzeptiert.

## Hosten

GitHub Pages: Branch als Source freigeben, Folder `/`. Kein Build-Schritt,
nur statische ES-Module. `.nojekyll` ist enthalten.

## Bedienung

1. **Mikrofon starten**, Permission erlauben.
2. *Optional:* **Ruhe-Kalibrierung (3s)** im „Erweitert"-Panel, um die
   Baseline für die aktuelle Umgebung zu seeden.
3. Scheibe anschlagen. Anschlag erscheint im großen Panel, Match-Hero
   oben aktualisiert sich.
4. Im Einlernen-Modus: Name eingeben → **Speichern**, oder im Disc-Select
   eine bereits existierende Scheibe wählen → der Anschlag wird als
   zusätzlicher Take dieser Scheibe gespeichert.
5. Im Erkennen-Modus: einfach immer weiter anschlagen, der Session-Verlauf
   füllt sich rechts.

## Match-Schwellen

- ≥ 70 % combined → **Treffer** (grüner Banner & Hero)
- 45–70 % → **wahrscheinlich** (blauer Hero)
- &lt; 45 % → **kein guter Treffer** (gelber Hero)

## Konsistenz beim Aufnehmen

- gleichbleibender Anschlagspunkt und -härte
- konstante Distanz zum Mikrofon
- ruhige Umgebung
- 2–4 Takes pro Scheibe einlernen, App nimmt automatisch das beste Take pro
  Scheibe für die Bewertung
