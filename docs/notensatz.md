# Notensatz aus MIDI

[Entwicklung](entwicklung.md) · [Bedienung](benutzung.md) · [Roadmap](roadmap.md)

## Woran wir Lesbarkeit messen

Das Notenbild soll beim Spielen ohne Tastenhinweise helfen. Die Hand, die Zählzeit und der nächste Griff sollen schneller zu erkennen sein als die Details. Ein Notenblatt wird nicht dadurch professioneller, dass es mehr Zeichen zeigt. Es wird besser, wenn jedes Zeichen eine musikalische Aufgabe hat und Platz bekommt.

Eine MIDI-Datei ist keine Partitur. Sie überliefert vor allem, wann welche Taste gedrückt und losgelassen wird. Tempo, Takt, Tonart und Spurnamen können dazukommen. Phrasierung, Stimmenführung, Artikulation, Wiederholungsform und die genaue Schreibweise sind daraus nicht eindeutig rekonstruierbar. Fehlende Informationen werden nicht als Originalsatz ausgegeben.

## Die Trennlinie im Code

1. **Spielmodell (`src/core.js`):** Rohe MIDI-Einsätze, Loslassen, Klangdauer mit Pedal, Tempo, Taktgrenzen und die wartenden Anschläge behalten ihr Timing. Ein zusammengefasster Notenwert ersetzt keine MIDI-Note. Die vorhandenen Übe- und Positionsdaten brauchen keine Umwandlung.
2. **Notationsmodell (`src/core.js`, `src/score.js`):** Zeichnerische Dauern und Tonbuchstaben sind vom Spielmodell getrennt. Es werden nur vorhandene Töne gesetzt. Eine Bearbeitung der Notation darf keine zusätzlichen Übeanschläge, Noten oder Taktgrenzen erzeugen.
3. **Layout und Zeichnung (`src/score.js`):** Zeichenflächen zuerst messen, dann Spalten verteilen, dann Bravura-Konturen zeichnen. Die Ansichten **Seitenweise** und **Mitlaufend** teilen sich denselben Satz. Nur Systemanfang und Breitenverteilung unterscheiden sich. Ein mitlaufender Ausschnitt behält seine absolute Koordinate, egal wo das sichtbare Fenster neu beginnt.

## Satzregeln

- **Tonart vor Einzelvorzeichen.** Gültige Tonartangaben aus der Datei werden übernommen, nicht aus einer Tonhöhenstatistik geraten. Die Seitenansicht wiederholt die Vorzeichnung am Systemanfang; die mitlaufende Zeile zeigt sie am Beginn und bei Wechseln. Passende Tonbuchstaben kommen zuerst; chromatische Töne erhalten ein lokales Kreuz, Be oder Auflösungszeichen. Lokale Vorzeichen gelten je Notenzeile, Oktave und Takt. Bindefortsetzungen behalten die Schreibweise ihres Anschlags. Das ersetzt keine harmonische Analyse für enharmonische Sonderfälle.
- **Rhythmus sichtbar gruppieren.** Balken ersetzen Fähnchen in zusammenhängenden kurzen Gruppen innerhalb einer Zählzeit. Im zusammengesetzten Metrum zählt die punktierte Zählzeit. Eine durchgehende Gruppe aus sechs Achteln kann im 3/4-Takt als Ganzes lesbarer sein. Pausen, Tonartwechsel und unklare überlappende Stimmen unterbrechen die Gruppierung. Echte Bindungen über die Taktgrenze bleiben.
- **Kein Kleinklein für ungenaue Loslasszeiten.** Das Satzraster bleibt bei einer Zweiunddreißigstelnote. Ist das Loslassen nicht rastergenau und ergäbe es sonst einen zerlegten Wert, sucht der Satz einen einzelnen Wert bis ungefähr eine Rastereinheit entfernt. Nahe Anschläge derselben Hand und die Taktgrenze begrenzen die Wahl. Ein bereits darstellbarer Wert oder ein rastergenaues Loslassen wird nicht so korrigiert. Diese Regel verändert weder Einsatz noch Klangdauer.
- **Notenzeilen nicht bei jeder Note wechseln.** Die App übernimmt benannte Handspuren. Bei genau zwei klingenden Spuren erkennt sie auch das eindeutige Paar `up:`/`down:` aus LilyPond-Pianoexporten. So bleibt ein Begleitgriff oberhalb des mittleren C auf der unteren Notenzeile. Ohne verlässliche Spuren bleibt die bisherige Tonhöhengrenze eine Annäherung; `up:`/`down:` allein schaltet keine Fingersatzautomatik frei.
- **Platz nach Bedarf statt nach Zeichenanzahl.** Beide Hände teilen sich Zeitspalten. Vorzeichen werden anhand ihrer Kontur in versetzte Spalten gestellt. Hals, Fähnchen, Punkt und versetzte Notenköpfe gehen in den Mindestabstand ein. Erst danach wird freie Breite rhythmisch verteilt. Im Zweifel eine eng gesetzte Zeile früher umbrechen, nicht enger quetschen.

## Vergleichsmethode

Nutze zwei unterschiedliche Eingänge: einen bekannten MIDI-Export mit Partitur und eine tatsächlich gespielte bzw. unregelmäßig gerasterte MIDI-Datei. Der Satz muss beim ersten Eingang vorhandene Struktur erhalten und beim zweiten lesbarer werden, ohne Rhythmus zu erfinden.

Als öffentlicher Kontrollfall eignet sich [Chopin, Walzer h-Moll op. 69 Nr. 2, Mutopia Nr. 511](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=511), nach Peters / Herrmann Scholtz, 1900a; der LilyPond-Satz ist als Public Domain ausgewiesen. MIDI und PDF müssen aus demselben Eintrag stammen. Vergleiche Schlüssel und Tonart, obere und untere Notenzeile, volle Achtelgruppen, Vorzeichen bei chromatischen Stellen und das Verhalten bei einem Tonartwechsel. Zähle PDF-Takte nicht blind gegen MIDI-Takte: Das PDF notiert einen Auftakt und Wiederholungszeichen, die MIDI-Datei überliefert dafür keine gleichwertige Partiturstruktur. Bögen für Phrasen, Dynamik und gedruckte Fingersätze sind kein Sollwert einer reinen MIDI-Ansicht.

Prüfe **Seitenweise** und **Mitlaufend** bei Desktop- und Handybreite. Suche dichte Akkorde, umgebrochene Systeme und echte Taktbindungen; prüfe, ob der Cursor weiterhin auf dem richtigen Anschlag steht. Sichere den automatischen Vergleich mit kleinen synthetischen Testdateien ab; private Katalogstücke, Bilder daraus und Übungsdaten gehören weder in Git noch ins Release.

## Wenn MIDI als Quelle nicht reicht

Ein gleichmäßiges nominelles Tempo und ein angegebenes Metrum machen aus frei eingespielten Zeitstempeln noch kein verlässliches Taktraster. Bei solchen Dateien bleiben manche kurzen Werte und Pausen mehrdeutig. Für eine ausgabentreue Ansicht ist eine vom Nutzer bereitgestellte Notensatzquelle mit Takt-, Auftakt- und Stimmeninformation der nächste Schritt, kein zusätzlicher Automatismus, der diese Angaben still errät. Echte Mehrstimmigkeit auf derselben Notenzeile und Triolen sind ebenfalls nicht vollständig aus MIDI ableitbar bzw. in dieser Ansicht nicht vollständig abgedeckt.
