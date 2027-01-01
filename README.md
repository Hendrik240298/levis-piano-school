# Levi's Piano School

Levi’s Piano School ist ein selbst gehostetes Übepult fürs Digitalpiano. Du legst deine eigenen MIDI-Dateien in den Katalog, hörst eine schwierige Stelle langsamer an und spielst sie am Klavier nach. Beim nächsten Mal steigst du an derselben Stelle wieder ein, statt den Takt neu zu suchen.

Die Hauptversion läuft mit **Docker Compose** auf deinem eigenen Server. Eingeladene Konten teilen sich den Katalog; Übepositionen, Statistik und Fingersatz-Korrekturen bleiben pro Konto getrennt. Es gibt keinen vorgegebenen Kurs und keine vorinstallierten Stücke. Siehe auch die [Roadmap](docs/roadmap.md).

## Mit Docker starten

Die mitgelieferte Compose-Datei baut die App aus dem Checkout. Sie bindet standardmäßig nur an `127.0.0.1:8087` und legt die Daten in `./data` ab. Der [Betriebsleitfaden](docs/deployment.md) erklärt Ersteinrichtung, Update mit Sicherung und HTTPS-Zugriff vom iPad. Für eine Neuinstallation die Ersteinrichtung nur kurz und nur am privaten Rechner freigeben. Den App-Port nicht direkt am Router freigeben.

![Levi's Piano School mit Mitlaufender Notenzeile, Klaviatur und Warte-Modus](docs/screenshot.png)

## Was es kann

- **Vollbild-Übefläche:** Notenblatt und Klaviatur teilen sich den ganzen Bildschirm, ohne Bildlauf und für das iPad quer optimiert. Der Teiler zwischen beiden lässt sich ziehen, mit dem Tausch-Pfeil liegt die Klaviatur oben, und das Bedienfeld (Modus, Hände, Tempo, Loop, MIDI) klappt beim Üben ganz weg. Die Notation füllt ihre Fläche mit etwa vier Takten, Zweifinger-Zoom vergrößert sie für schwierige Stellen, und Doppeltipp aufs Notenblatt stellt die automatische Größe wieder her.
- **MIDI aus dem Katalog üben:** `.mid`- oder `.midi`-Datei hochladen und die Stück-Kachel öffnen. Die App liest das Originaltempo und Tempowechsel aus der Datei.
- **Klaviatur und Notenblatt:** 61-Tasten-Ansicht, Notenzeile mit Violin- und Bassschlüssel, Einzelhand- oder Beidhand-Ansicht.
- **Warten:** Der Zeiger zeigt die nächste Spielstelle. **Im Takt** läuft er im MIDI-Tempo zur Note und wartet dort; **Frei** akzeptiert auch frühere Anschläge.
- **Legato und Akkorde:** Eine noch gehaltene vorige Taste blockiert die nächste Note nicht. Gemeinsame Töne eines Akkordwechsels dürfen liegen bleiben; wiederholte Noten brauchen einen neuen Anschlag.
- **Tempo und Anhören:** Bei **Start** laufen die Noten stumm mit; **Anhören** erzeugt synchron einen Klavierklang aus derselben MIDI-Datei, auch langsamer, pro Hand und im Loop. Es braucht keinen Audio-Upload und keinen Netzzugriff für die Klangerzeugung.
- **Loop:** Taktbereich per Zahlenfeld oder direkt im Notenblatt wählen.
- **Mitlaufende Zeile:** Der Zeiger bleibt mittig, die Noten laufen von rechts nach links. Wischen scrollt frei mit Schwung; der Taktregler und das Taktfeld springen direkt zu einem Takt. Die Ansicht **Zeilen** zeigt weiterhin klassische Zeilen mit Umbruch.
- **Klavierverbindung:** Die Anzeige wechselt bei der ersten empfangenen Note auf **Verbunden**. Mehrere Eingänge werden entdoppelt. Nur dann erscheint neben dem Verbindungsstatus ein kleiner Pfeil (**Eingang wählen**), um bei Bedarf von **Automatisch** auf einen bestimmten Eingang zu wechseln. Die Statuszeile zeigt empfangene Note, Kanal und Annahmestatus.

## Digitalpiano anschließen

1. Digitalpiano per USB (oder MIDI-Interface) anschließen oder über Bluetooth-MIDI mit dem Gerät koppeln.
2. Ein Stück im Katalog öffnen. Die App startet den MIDI-Zugriff mit diesem Tipp. Wenn der Browser nach der Freigabe fragt, erlaube den Zugriff; sonst kannst du direkt spielen. **Klavier freigeben** erscheint im Übepult nur, wenn der automatische Zugriff fehlschlägt. Die Offline-Datei fragt beim bloßen Öffnen nicht nach Zugriff.
3. Eine Taste spielen: Sobald die Note ankommt, steht oben **Verbunden**. Du kannst direkt mit dem Üben anfangen; die erste Note zählt bereits mit.

Auf dem iPad unterstützt Safari kein Web MIDI. Dort eine Web-MIDI-fähige Browser-App wie **MIDIWeb Browser** verwenden und darin die Seite öffnen. Wenn trotz mehrerer Eingänge keine Note ankommt, über den Pfeil am Verbindungsstatus gezielt das Digitalpiano auswählen.

Die Statuszeile im Bedienfeld zeigt zum Beispiel `C5 · Kanal 1 · angenommen` oder `wartet auf …`. Kommt dort trotz Tastendruck keine neue Note an, ist die MIDI-Verbindung oder der gewählte Eingang zu prüfen.

## Konten, Katalog und Übungsprotokoll

- **Konten nur mit Einladung:** Bei ausdrücklich aktivierter **Ersteinrichtung** wird das Admin-Konto angelegt (Benutzername + langer, zufälliger Schlüssel). Admins erstellen unter **Verwaltung** Einladungsschlüssel und geben sie weiter. Eingeladene registrieren sich mit Benutzername + Einladungsschlüssel; dieser Schlüssel ist danach ihr Zugangsschlüssel. Anmeldeschlüssel werden nur als Hash gespeichert; nach wiederholten Fehlversuchen greift eine temporäre Sperre.
- **Anmeldung als Barriere:** Die Anmeldung ist eine eigene Vollbildseite; dahinter ist nichts von der Übeseite sichtbar. Nach der Anmeldung öffnet sich die **Katalogseite** (Startseite) mit zwei Kachel-Abschnitten: **Zuletzt gespielt** (persönlich, die letzten 10 geübten Stücke) und **Katalog** (alle Dateien).
- **Katalog:** Angemeldete Nutzer laden über **Datei hochladen** MIDI-Dateien (`mid`, `midi`, bis 2 MB) und Audio-Dateien (`mp3`, `wav`, `ogg`, `m4a`, `aac`, bis 20 MB) hoch. Alle Angemeldeten sehen die Dateien als Kacheln: Tipp auf eine MIDI-Kachel öffnet das Übepult, Tipp auf eine Audio-Kachel spielt sie direkt in der Kachel ab. Löschen dürfen Admins und die hochladende Person. Importierte Stücke zeigen auf ihrer Kachel Quelle und Lizenz und verlinken die konkrete Ausgabe.
- **MIDI suchen:** Der Knopf neben **Datei hochladen** öffnet die Mutopia-Suche. Sie zeigt passende Klavierfassungen mit MIDI-Eintrag. Jeder Treffer mit genau einer direkten MIDI-Datei lässt sich über **Hinzufügen** übernehmen. Optional gehört das passende **Notenblatt (PDF)** dazu. Einträge ohne direkte MIDI (nur Archiv) zeigen **Quelle öffnen**. Der Suchtext bleibt beim eigenen Server. Wenn Mutopia nicht erreichbar ist, bleibt der manuelle Upload nutzbar.
- **Hinweise:** Betreiber können eine [Mitteilung für alle Konten](docs/deployment.md#hinweise-und-release-notizen) hinterlegen. Jede ID erscheint höchstens einmal pro Konto und nur in der gehosteten App.
- **Übepult:** Öffnet sich aus dem Katalog. **← Katalog** führt zurück zur Startseite. Das Öffnen eines Stücks wird unter „Zuletzt gespielt“ vermerkt.
- **Weiterüben:** Der letzte bearbeitete Abschnitt lässt sich aus dem Katalog mit Position, Loop, Hand und Tempo weiterüben. Ein normales Öffnen der Stück-Kachel startet dagegen am Anfang. Die Wiedergabe startet nicht von selbst.
- **Übestatistik:** Mit einem verbundenen MIDI-Keyboard protokolliert die App beim geöffneten Stück Anschläge, Loslassen und Sustain — im Wartemodus zusätzlich die erwarteten Töne je Anschlag sowie App-Version und MIDI-Eingänge je Durchlauf. Die Ansicht zeigt Anschläge und geschätzte Übezeit **pro Tag und pro Stück**. Übezeit ist die Summe der Abstände zwischen Anschlägen bis zu 30 Sekunden, keine offene Browserzeit; nur Referenz hören zählt nicht. Tage folgen der lokalen Zeitzone des Browsers.
- **Diagnose-Log:** Seitenfehler, MIDI-Anschlusswechsel und Tonwiedergabe-Fehler werden gesammelt und pro Konto unter `data/diagnostics/` gespeichert (begrenzt auf 2 MiB pro Konto, älteste Einträge zuerst). Die Zuordnung bleibt auch beim Wechsel der Anmeldung im selben Browser erhalten. Einblick per `GET /api/diagnostics` für das eigene Konto. Diagnose-Schreibfehler stören das Üben nie.
- **Übungsdaten exportieren:** JSON mit den eigenen MIDI-Ereignissen und ihren Zeit- und Taktbezügen, bei Bedarf zur eigenen Auswertung oder freiwilligen Weitergabe. Der Speicher ist pro Konto begrenzt (1 MiB pro Durchlauf, 16 MiB insgesamt); volle Durchläufe werden fortgesetzt, bei vollem Konto hilft eine Sicherung über **Übestatistik** und anschließendes bewusstes Leeren. Es findet kein automatischer KI-Aufruf statt. Wartemodus-Hinweise sind Beobachtungen, keine Genauigkeitswertung. Nicht bestätigte Schreibvorgänge probiert die Seite erneut; beim Schließen während einer Störung können die letzten ungespeicherten Ereignisse verloren gehen.
- **Feedback:** Der Knopf **Feedback** auf der Katalogseite speichert jeden Eintrag mit Datum und Benutzername in `data/feedback.md`. Admins können die Datei unter **Verwaltung → Feedback ansehen** öffnen.
- **Daten:** Alles liegt im Volume `data/`: `users.json` (Konten und Einladungen), `music.json`, `music/`, `plays.json`, `practice/`, `fingering/` (abgeleiteter Fingersatz-Cache), `fingers.json` (persönliche Fingersatz-Korrekturen), `diagnostics/` (begrenztes Fehler- und Anschluss-Log je Konto), `retired-accounts/` (Archiv entfernter Konten), `feedback.md` und `session.key`. Wird ein Konto entfernt, verschiebt der Server dessen Übungsverlauf, Diagnose und persönliche Fingersatz-Korrekturen nach `data/retired-accounts/<id>/`, statt sie im aktiven Kontopfad zu belassen; das Archiv wird nicht automatisch gelöscht. Bei einem Upgrade kann die alte `invites.json` als nicht mehr verwendete Datei erhalten bleiben. `data/` gehört nicht ins Git.

## Bedienung

| Bereich | Wirkung |
| --- | --- |
| **Profil 1–3** | Ein Profil wählen, Übemodus oder Ansicht ändern, dann **Profil speichern**. Ohne Speichern bleibt das Profil unverändert. Kontogebunden im Docker-Betrieb, lokal in der Offline-Datei. |
| **Warten / Tempo** | Warten stoppt an jeder Spielstelle; Tempo spielt die gewählte Passage automatisch ab. |
| **Im Takt / Frei** | Bestimmt, ob eine Spielstelle erst am Zeiger oder schon vorher zählt. Standard: **Frei**. |
| **Beide / Links / Rechts** | Filtert die sichtbaren Noten und die erwarteten Anschläge nach Hand. |
| **Start / Pause** | Startet stumm oder pausiert die Wiedergabe. Eingeklappt liegt der Knopf als Symbol in der Scroller-Zeile unten. |
| **Anhören** | Spielt die MIDI-Referenz mit Ton ab; erneutes Antippen stoppt sie. |
| **25 %–100 %** | Wählt die Geschwindigkeit relativ zum MIDI-Tempo; die Vorwahl sitzt direkt neben dem Tempo-Modus. |
| **Loop** | Wiederholt einen Taktbereich; nach dem Wischen im Notenblatt pausiert die Wiedergabe. |
| **Mitlaufend / Zeilen** | Wechselt im Bedienfeld zwischen durchlaufender Notenzeile und Seitenumbruch; das Blättern der Zeilenansicht liegt in der Scroller-Zeile. |
| **Einklappen** | Blendet Titelzeile und Bedienfeld aus, damit Noten und Klaviatur den ganzen Bildschirm nutzen. Der Zustand bleibt gespeichert. |
| **Teiler ziehen** | Verschiebt die Aufteilung zwischen Notenblatt und Klaviatur; Doppeltipp auf den Teiler stellt die Mitte wieder her. Die Klaviatur behält dabei Klavier-Proportionen. |
| **Noten- und Klaviersymbol** | Blenden den jeweiligen Bereich aus oder wieder ein. Ein Bereich bleibt immer sichtbar. Die Wahl bleibt gespeichert und die Schalter bleiben auch bei eingeklapptem Bedienfeld erreichbar. |
| **123 Fingersatz** | Zeigt Vorschläge für Einzelnoten, Doppelgriffe und kompakte Akkorde bei eindeutig benannten MIDI-Handspuren. Bei einem Griff stehen die Ziffern übereinander (höherer Ton oben) und auf den jeweiligen Zieltasten. Note, Ziffer oder `+` antippen, um einen Finger zu setzen – auch ohne automatischen Vorschlag. Die anderen Vorschläge im selben Griff und in der folgenden Phrase derselben Hand werden bei Bedarf angepasst; frühere Noten, die andere Hand und eigene Ziffern bleiben unverändert. Nur eigene Ziffern sind unterstrichen und pro Konto gespeichert. **Vorschlag** entfernt die eigene Setzung. Zum freien Spielen `123` wieder ausschalten. |
| **⇅ Tauschen** | Legt die Klaviatur über oder unter das Notenblatt. |
| **Zweifinger-Zoom** | Vergrößert oder verkleinert die Noten im Notenfeld; Doppeltipp aufs Notenblatt stellt die automatische Größe wieder her. |
| **Taktregler / Taktfeld** | Springt direkt zu einem Takt; daneben stehen Fortschritt beziehungsweise Zeit, und **Von vorn** springt zum Anfang beziehungsweise Loop-Anfang. |
| **Tastenanschlag** | Bei Akkorden alle erwarteten Tasten zusammen halten. Die vorige Note darf noch gehalten sein. |

## Grenzen

- Der [Fingersatz-Algorithmus](docs/fingering.md) liefert Vorschläge, keine verbindliche Empfehlung für jede Hand oder Artikulation.
- **Anhören** verwendet einen synthetischen Klavierklang, keine Aufnahme eines akustischen Klaviers. Der Synthesizer erzeugt das, was in der MIDI-Datei steht; fehlenden Fingersatz oder Ausdruck ergänzt er nicht.
- Unterstützt werden Standard-MIDI-Dateien vom Typ 0 und 1 mit PPQ-Taktauflösung, bis 2 MB, 20.000 Noten, 1.500 Takte und 120.000 Notenabschnitte.
- Die Notenschrift ist für die Übungsansicht vereinfacht. Vorzeichen werden als Kreuz oder Auflösungszeichen gezeigt, nicht als Schlüssel-Tonart; enharmonische Schreibweisen werden aus den MIDI-Tönen nicht abgeleitet. Takte mit übergebundenen Noten werden mit Haltebogen dargestellt.
- Die Handaufteilung wird aus Spurnamen wie `Right`/`Left` abgeleitet und sonst anhand der Tonhöhe um C4 geschätzt. MIDI-Dateien selbst enthalten keine Handangabe.
- Web MIDI benötigt einen geeigneten Browser. Safari unterstützt es nicht; Chrome, Edge und andere Chromium-basierte Browser sowie MIDIWeb Browser auf dem iPad können es bereitstellen.
- Die MIDI-Datei bleibt im eigenständigen Betrieb vollständig im Browser. Im Server-Modus werden hochgeladene Katalogdateien dagegen auf dem Server gespeichert und sind für alle Angemeldeten sichtbar.

## Ressourcenbedarf

Der Server läuft als schlanker Node-Container ohne externe Laufzeit-Abhängigkeiten. Im Betrieb benötigt er rund 18 MiB Arbeitsspeicher und im Leerlauf praktisch 0 % CPU — Rechenzeit fällt nur kurzzeitig an, während Anfragen bedient werden. Das Container-Image ist nach dem Multi-Stage-Build etwa 240 MB groß. Ein separater Datenbank- oder Cache-Dienst ist nicht nötig; der gesamte Zustand liegt als Dateien im eingebundenen Datenverzeichnis. Damit ist der Betrieb auch auf kleiner Hardware problemlos möglich.

## Optional: einzelne HTML-Datei

Für eine Übung ohne Server kannst du die [HTML-Datei herunterladen](https://github.com/Hendrik240298/levis-piano-school/releases/latest/download/levis-piano-school.html) und direkt öffnen. Sie lädt MIDI-Dateien lokal und braucht kein Konto. Katalog, Weiterüben, Statistik und persönliche Fingersätze gibt es nur in der gehosteten App. Wenn der Browser an einer lokalen Datei kein Web MIDI anbietet, kannst du `npm run serve` verwenden (benötigt Python 3) und `http://localhost:8080` öffnen.

## Entwicklung

Voraussetzungen: Node.js 22 oder neuer und npm. Der [Betriebsleitfaden](docs/deployment.md#lokale-entwicklung-ohne-container) zeigt, wie du den Server mit einem separaten Test-Datenverzeichnis startest.

```bash
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

Die CI prüft die Anmeldung, Katalog und Übungsabläufe im Browser und startet das Docker-Image mit Testdaten. Die einzelne HTML-Datei nutzt dieselben Quellen; sie bleibt als Zusatzdownload verfügbar.

Die Quelle liegt in `src/`:

| Datei | Inhalt |
| --- | --- |
| `src/index.html` | HTML-Vorlage und Texte |
| `src/styles.css` | Styling und responsive Ansichten |
| `src/core.js` | MIDI-Parser, Notendauern, Tempo, Warte-/Tempo-Logik, Legato, MIDI-Diagnose |
| `src/fingering.js` | Fingersatz-Regeln und Anker-Neuberechnung, gemeinsam für Server und Browser |
| `src/score.js` | Notensystem, Takt- und Zeilenlayout, Klaviatur |
| `src/audio.js` | Lokale MIDI-Referenzwiedergabe mit Web Audio |
| `src/ui.js` | Browser-Steuerung, Touch/Scrollen, Web MIDI, Import, Diagnose |
| `src/app.js` | Anmeldung, Katalog, Übungsprotokoll und Feedback im Server-Modus |
| `src/assets/` | Bravura-Schriftquelle und Lizenz für die reproduzierbare Glyphen-Erzeugung |
| `server/` | Anwendung: Anmeldung, Katalog, Übungsprotokoll (`practice.mjs`), Fingersatz-Cache, Diagnose-Log (`diagnostics.mjs`) |
| `scripts/build.mjs` | baut CSS, JS und Glyphen zu `dist/index.html` zusammen |
| `tests/` | Node-Tests für Kernlogik und Build-Ausgabe |

`dist/index.html` wird nicht von Hand bearbeitet, sondern mit `npm run build` erzeugt. Neue Oberflächentexte sind deutsch; die App ist als eigenständige Datei ohne externe Ressourcen verwendbar.

## Lizenz

Der Anwendungscode steht unter der [MIT-Lizenz](LICENSE). Die eingebetteten Notensymbol-Umrisse stammen aus der Schrift **Bravura 1.392** unter der SIL Open Font License 1.1; Details und Quellen stehen in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) und in der eingebauten Lizenz der erzeugten Seite.
