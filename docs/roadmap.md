# Roadmap: persönliches Klavier-Übepult

Levi's Piano School soll den Einstieg ins Klavierspielen leicht machen und beim Üben eigener Stücke mitwachsen. Es soll am Digitalpiano einfach sein, eine Stelle anzuhören, sie zu wiederholen und am nächsten Tag dort weiterzuspielen. Der Schwerpunkt liegt auf dem selbst gehosteten Übepult mit eigenem MIDI-Katalog und privaten Übungsdaten. Die einzelne HTML-Datei bleibt als einfache Offline-Variante verfügbar. [Warum ich Levi's Piano School gebaut habe](../README.md#warum-ich-levis-piano-school-gebaut-habe)

## Diese Ausbaustufe

- [x] Eigene MIDI-Dateien im Katalog sammeln und direkt öffnen; eine zusätzliche Audiodatei ist für die Vorschau nicht nötig.
- [x] Titel bei Mutopia suchen, zur konkreten Fassung Quelle und optional das PDF ansehen und Solo-Klavier-MIDIs mit Direktlink gezielt hinzufügen — unabhängig von Lizenz und Ausgabejahr, die Lizenzangabe bleibt am importierten Stück. Keine vorinstallierten Stücke.
- [x] **Anhören** aus dem MIDI im Browser: Klavierklang, Originaleinsätze und Dauern, Anschlagstärke, Tempowechsel, Sustain, Tempoauswahl, Handfilter und Loop. Stummes Mitspielen bleibt möglich.
- [x] **Weiterüben**: Position, Schleife, Hand, Modus und Tempo im eigenen Konto speichern, nach dem Neuladen wiederherstellen und nicht automatisch abspielen.
- [x] **Profil 1–3**: Drei persönliche Einstellungen für Übemodus und Ansicht speichern und an derselben Stelle wechseln, ohne Hand, Schleife oder Übeposition zu ersetzen.
- [x] MIDI-Anschläge, Loslassen und Sustain beim Üben protokollieren. Gespiegelte Eingänge sollen nicht doppelt zählen; Abspielen der Referenz erzeugt keine Übungsereignisse.
- [x] **Übestatistik pro Tag und pro Stück**: geschätzte aktive Übezeit und Anschläge. Der Wartemodus kann wiederholt auffällige Takte nennen, aber vergibt keine Note. Einzelne Durchläufe stehen nur im Export, nicht in der Statistikansicht.
- [x] **JSON-Export** der eigenen Ereignisse für persönliche Auswertung. Kein KI-Login, keine automatische Übertragung, keine Ausgabe aus fremden Konten.
- [x] **Fingersatz-Vorschläge** aus dem MIDI: einmal pro Stück serverseitig berechnet, über `123` im Notenbild und auf der Klaviatur einblendbar. Bei eindeutig benannten Handspuren berücksichtigt die Suche auch Doppelgriffe, kompakte Akkorde und gehaltene Töne. Ungeeignete Griffe bekommen keinen automatischen Vorschlag.
- [x] **Eigene Fingersatz-Anker:** Pro Ton über die Ziffer, das `+` oder den Notenkopf setzbar und unterstrichen. Die App passt automatische Finger im selben Griff und im folgenden Teil derselben Handphrase an. Frühere Noten, die andere Hand und weitere eigene Setzungen bleiben unverändert. Eigenes bleibt pro Konto gespeichert.
- [x] **Beweislage für Verbesserungen:** Das Übungsprotokoll speichert je Anschlag die erwarteten Töne, App-Version und MIDI-Eingänge; ein begrenztes Diagnose-Log sammelt Seiten-, Anschluss- und Tonfehler je Konto und benennt seit v1.11.1 auch zurückgesetzte Warteeingaben (Ursache, Takt, erhaltene Anschläge) sowie je Episode verworfene MIDI-Nachrichten versteckter oder unfokussierter Seiten. Zusammen mit Fingersatz-Korrekturen und Feedback kann eine Auswertung gezielt Fehler finden, statt zu raten.
- [ ] Am tatsächlich eingesetzten iPad, USB-MIDI-Interface und Klavier prüfen: Vorschau, Loop-Grenze, zwei Aufnahmen desselben Stücks, Wiederaufnahme und Export. Getrennt von automatischen Tests und ohne Änderung der Netzkonfiguration.

## Als Nächstes, wenn es beim Üben hilft

- [x] **Notenbild zum Mitlesen:** Tonart und Vorzeichen setzen, Rhythmus mit Balken gruppieren und Zeichenabstände aus ihren Konturen bestimmen. [Satzregeln und Vergleichsmethode](notensatz.md).
- [ ] **Gesetzte Noten als eigene Quelle prüfen:** Eine mitgebrachte Partitur passgenau zur MIDI-Fassung verknüpfen, damit Auftakt, Stimmen und Phrasierung nicht aus Spieldaten erraten werden müssen.
- [ ] **Durchspielen ohne Stopp:** Notenbild ohne Tastenhinweise, optionaler Einzähler/Metronom. Rhythmus nur bei bekanntem Bezugstempo und nach Prüfung der MIDI- und Audiolatenz rückmelden. Zuerst eine nachvollziehbare Stelle nennen statt einer Genauigkeitsnote.
- [ ] **Abschnitte merken:** mehrere benannte Stellen pro Stück, z. B. „Übergang Takt 3 → 4“, unabhängig vom letzten Cursor. Später gezielt eine ältere Stelle ohne Hilfen abrufen.
- [ ] **Eigene Bibliothek organisieren:** Suche und Stückmetadaten, sobald die Sammlung unübersichtlich wird; verschiedene Fassungen bewusst getrennt halten. Für problematische MIDI-Dateien eine manuelle Handzuordnung statt mehr Heuristiken.
- [ ] **Fingersatz-Regeln verbessern:** Anhand der gespeicherten Korrekturen gezielt Kosten und Grenzfälle in `src/fingering.js` nachjustieren; anschließend `FINGERING_VERSION` erhöhen, damit die Caches neu berechnet werden.
- [ ] **Auswertung eingrenzen:** Export nach Stück und Zeitraum; optional Referenz-Ereignisse oder ein vom Nutzer bereitgestelltes MIDI beilegen. Ein kurzes Auswertungsschema für Timing, Notentreffer und wiederkehrende Stellen; Hände, Haltung und musikalischer Ausdruck nicht aus bloßen Tastendaten behaupten.
- [ ] **Klang bei Bedarf verbessern:** einen optionalen, lokal gespeicherten Klavier-Klangsatz mit klaren Weitergaberechten oder MIDI-Ausgabe ans Digitalpiano prüfen. WAV-Export nur bei konkretem Bedarf; für das Üben reicht synchrones Anhören.
- [ ] **Datenpflege:** den JSON-Export in die App wieder einlesen können. Export und bewusstes Leeren des eigenen Übungsverlaufs gibt es bereits; ein Betreiber-Backup des gesamten Datenverzeichnisses ist ein anderer Vorgang.

## Bewusst nicht geplant

Einsteigerkurs, gegängeltes Onboarding, Streaks, öffentliche Profile, lizenzierter Fremdkatalog, akustische Erkennung per Mikrofon und KI-Bewertungen in der App. MIDI ist hier ein Übungs- und Messwerkzeug, kein Ersatz für das eigene Gehör.
