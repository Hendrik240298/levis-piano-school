# Entwicklung

[Zur Übersicht](../README.md) · [Roadmap](roadmap.md)

## Build und Tests

Voraussetzungen: Node.js 22 oder neuer und npm. Die CI verwendet Node.js 22. Führe die Befehle im App-Checkout aus:

```bash
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

`npm test` baut `dist/index.html` und startet die Node-Tests. `npm run test:browser` prüft die gebaute App in Chromium, unter anderem lokale HTML-Datei, Übepult und gehostete Abläufe. Die CI prüft zusätzlich den Container-Start mit Testdaten. Für die gehostete App ohne Docker nutze den [lokalen Testbetrieb mit einem eigenen Datenverzeichnis](deployment.md#lokale-entwicklung-ohne-container).

`npm run build` baut die einzige Standalone-HTML; nicht von Hand bearbeiten. Du kannst `dist/index.html` direkt öffnen oder mit `npm run serve` (Python 3 erforderlich) auf `http://localhost:8080` bereitstellen. Neue Oberflächentexte bleiben deutsch, die Standalone-Datei bleibt ohne externe Ressourcen lauffähig.

## Wo ändere ich was?

| Pfad | Zuständigkeit |
| --- | --- |
| `src/index.html`, `src/styles.css` | Interface, Texte und responsive Ansichten |
| `src/core.js` | MIDI-Parser, Notendauern, Tempo, Warte- und Tempo-Logik |
| `src/score.js`, `src/ui.js` | [Notensatz und Layout](notensatz.md), Klaviatur, Touch- und Browser-Steuerung, Web MIDI |
| `src/fingering.js` | Fingersatz-Regeln und Neuberechnung an eigenen Setzungen |
| `src/audio.js` | MIDI-Referenzwiedergabe mit Web Audio |
| `src/app.js` | Anmeldung, Katalog, Übungsprotokoll und Feedback im Server-Modus |
| `src/assets/`, `scripts/build.mjs` | Bravura-Schriftquelle, Lizenz und Erzeugung der Standalone-Datei |
| `server/` | Gehostete App mit Katalog, Konten, Übungsdaten, Diagnose und Mutopia-Suche |
| `tests/` | Node- und Browser-Tests |

[Screenshots und Beispiel-MIDIs neu erzeugen](showcase/README.md#screenshots-neu-erzeugen). Nutze dafür keine Dateien, Konten oder Übungsdaten aus einer laufenden Instanz.
