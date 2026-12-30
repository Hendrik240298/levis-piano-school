# Roadmap: persönliches Klavier-Übepult

Levi’s soll am eigenen Digitalpiano drei Fragen beantworten: **Wie klingt die Stelle? Wo mache ich weiter? Welche Stelle will ich noch einmal üben?** Der Schwerpunkt liegt auf dem selbst gehosteten Übepult: eigener MIDI-Katalog, verlässlicher Wiedereinstieg und private Übungsdaten. Die einzelne HTML-Datei bleibt als einfache Offline-Variante verfügbar.

## Diese Ausbaustufe

- [x] Eigene MIDI-Dateien im Katalog sammeln und direkt öffnen; eine zusätzliche Audiodatei ist für die Vorschau nicht nötig.
- [x] **Anhören** aus dem MIDI im Browser: Klavierklang, Originaleinsätze und Dauern, Anschlagstärke, Tempowechsel, Sustain, Tempoauswahl, Handfilter und Loop. Stummes Mitspielen bleibt möglich.
- [x] **Weiterüben**: Position, Schleife, Hand, Modus und Tempo im eigenen Konto speichern, nach dem Neuladen wiederherstellen und nicht automatisch abspielen.
- [x] **Profil 1–3**: Drei persönliche Einstellungen für Übemodus und Ansicht speichern und an derselben Stelle wechseln, ohne Hand, Schleife oder Übeposition zu ersetzen.
- [x] MIDI-Anschläge, Loslassen und Sustain beim Üben protokollieren. Gespiegelte Eingänge sollen nicht doppelt zählen; Abspielen der Referenz erzeugt keine Übungsereignisse.
- [x] **Übestatistik pro Tag und pro Stück**: geschätzte aktive Übezeit und Anschläge. Der Wartemodus kann wiederholt auffällige Takte nennen, aber vergibt keine Note. Einzelne Durchläufe stehen nur im Export, nicht in der Statistikansicht.
- [x] **JSON-Export** der eigenen Ereignisse für persönliche Auswertung. Kein KI-Login, keine automatische Übertragung, keine Ausgabe aus fremden Konten.
- [x] **Fingersatz-Vorschläge** aus dem MIDI: einmal pro Stück serverseitig berechnet, über einen kleinen Schalter ein- und ausblendbar — im Notenbild und auf der jeweils markierten Zieltaste. Nur bei eindeutig benannten Handspuren; Akkorde und unklare Stellen bleiben leer. Die Regeln sind bewusst simpel und lassen sich später nachjustieren, ohne das Speicherformat zu ändern.
- [x] **Eigene Fingersatz-Anker:** Eine korrigierte Ziffer bleibt unterstrichen und pro Konto gespeichert. Sie verändert nur die folgenden automatischen Vorschläge derselben Hand und Phrase; frühere Noten und spätere eigene Anker bleiben fest. Auch eine bisher leere Einzelnote lässt sich über ihr `+` oder den Notenkopf manuell festlegen; Akkorde bleiben ausgenommen. Die gesammelten Korrekturen sind die Grundlage, um die automatischen Regeln später gezielt zu verbessern.
- [x] **Beweislage für Verbesserungen:** Das Übungsprotokoll speichert je Anschlag die erwarteten Töne, App-Version und MIDI-Eingänge; ein begrenztes Diagnose-Log sammelt Seiten-, Anschluss- und Tonfehler je Konto. Zusammen mit Fingersatz-Korrekturen und Feedback kann eine Auswertung gezielt Fehler finden, statt zu raten.
- [ ] Am tatsächlich eingesetzten iPad, USB-MIDI-Interface und Klavier prüfen: Vorschau, Loop-Grenze, zwei Aufnahmen desselben Stücks, Wiederaufnahme und Export. Getrennt von automatischen Tests und ohne Änderung der Netzkonfiguration.

## Als Nächstes, wenn es beim Üben hilft

- [ ] **Durchspielen ohne Stopp:** Notenbild ohne Tastenhinweise, optionaler Einzähler/Metronom. Rhythmus nur bei bekanntem Bezugstempo und nach Prüfung der MIDI- und Audiolatenz rückmelden. Zuerst eine nachvollziehbare Stelle nennen statt einer Genauigkeitsnote.
- [ ] **Abschnitte merken:** mehrere benannte Stellen pro Stück, z. B. „Übergang Takt 3 → 4“, unabhängig vom letzten Cursor. Später gezielt eine ältere Stelle ohne Hilfen abrufen.
- [ ] **Eigene Bibliothek organisieren:** Suche und Stückmetadaten, sobald die Sammlung unübersichtlich wird; verschiedene Fassungen bewusst getrennt halten. Für problematische MIDI-Dateien eine manuelle Handzuordnung statt mehr Heuristiken.
- [ ] **Fingersatz-Regeln verbessern:** Anhand der gespeicherten Korrekturen gezielt Kosten und Grenzfälle in `src/fingering.js` nachjustieren; anschließend `FINGERING_VERSION` erhöhen, damit die Caches neu berechnet werden.
- [ ] **Auswertung eingrenzen:** Export nach Stück und Zeitraum; optional Referenz-Ereignisse oder ein vom Nutzer bereitgestelltes MIDI beilegen. Ein kurzes Auswertungsschema für Timing, Notentreffer und wiederkehrende Stellen; Hände, Haltung und musikalischer Ausdruck nicht aus bloßen Tastendaten behaupten.
- [ ] **Klang bei Bedarf verbessern:** einen optionalen, lokal gespeicherten Klavier-Klangsatz mit klaren Weitergaberechten oder MIDI-Ausgabe ans Digitalpiano prüfen. WAV-Export nur bei konkretem Bedarf; für das Üben reicht synchrones Anhören.
- [ ] **Datenpflege:** persönlichen Verlauf löschen und Export/Backup wieder einlesen können, sobald echte Übungshistorie gesammelt ist. Aufbewahrung und Speichergrenzen erläutern; keine automatische Weitergabe.

## Bewusst nicht geplant

Einsteigerkurs, gegängeltes Onboarding, Streaks, öffentliche Profile, lizenzierter Fremdkatalog, akustische Erkennung per Mikrofon und KI-Bewertungen in der App. MIDI ist hier ein Übungs- und Messwerkzeug, kein Ersatz für das eigene Gehör.
