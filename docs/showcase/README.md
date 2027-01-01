# Showcase: Beispiel-MIDIs und Bilder

[Zur Übersicht](../../README.md) · [Anleitung zum Üben](../benutzung.md)

## Drei Stücke zum Ausprobieren

Die kurzen Fingerübungen haben je zwölf Takte und getrennte Spuren für beide Hände. Lade eine Datei herunter und wähle im gehosteten Katalog **Datei hochladen**. In der Offline-HTML verwendest du **MIDI öffnen**.

| MIDI | Damit kannst du anfangen |
| --- | --- |
| [Morgenlicht](morgenlicht.mid) | Spiele zuerst die rechte Hand. Setze einen Loop über Takte 5–8, springe zu Takt 6 und teste **Weiterüben**, nachdem du ein paar Tasten angeschlagen hast. |
| [Kleine Wellen](kleine-wellen.mid) | Hör dir einen Takt an und wechsle dann zwischen rechter Hand und beiden Händen. |
| [Abendspaziergang](abendspaziergang.mid) | Probier den Unterschied zwischen **Frei** und **Im Takt**. |

Die drei MIDI-Dateien sind eigens erstellte Übungen und unter [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) frei nutzbar. Es sind keine Aufnahmen, Bearbeitungen oder Downloads fremder Stücke. Die gehostete App importiert sie nicht automatisch.

## Screenshots neu erzeugen

Im App-Checkout mit Node.js 22 oder neuer und npm:

```bash
npm ci
npm run build
npx playwright install chromium --only-shell
node scripts/capture-showcase.mjs
```

Das [Skript](../../scripts/capture-showcase.mjs) startet den regulären Server nur auf `127.0.0.1` mit einem zufällig gewählten Port und einem temporären Datenverzeichnis. Es legt ein separates Demo-Konto an, lädt die Übungsdateien hoch und spielt per simuliertem MIDI-Eingang. Die Übestatistik zeigt dabei keine echten Übungszeiten. Das Skript prüft den Wiedereinstieg und den JSON-Export und erfasst das Übepult sowohl mit sichtbarem als auch mit eingeklapptem Bedienfeld. Es aktualisiert sechs PNGs und drei MIDI-Dateien und räumt den Testserver samt Daten auf. Es braucht keinen Zugriff auf eine bestehende Instanz und ändert weder deren Katalog noch deren Daten.

In der Suche erscheint ein kleiner, festgehaltener Satz echter Mutopia-Titelmetadaten: Erik Saties [Gymnopédie Nr. 1](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37), [Nr. 2](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=38) und [Nr. 3](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=39). Diese Fassungen dienen nur zur Darstellung der Suche. Für die Screenshots werden keine Notenblätter oder MIDI-Dateien von Mutopia geladen oder in dieses Repository kopiert.
