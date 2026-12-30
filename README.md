# Levi's Piano School

Ein schlankes Klavier-Übepult für den Browser: eigene MIDI-Datei öffnen, anhören und am Digitalpiano im eigenen Tempo üben. Als eigenständige Datei läuft alles lokal auf dem Gerät – ohne Konto, Server oder Upload. Der optionale Server-Modus bietet einen geteilten Katalog und ein persönliches Übungsprotokoll. Zur geplanten Weiterentwicklung siehe die [Roadmap](docs/roadmap.md).

### [⬇ HTML herunterladen](https://github.com/Hendrik240298/levis-piano-school/releases/latest/download/levis-piano-school.html)

Die Datei ist eine einzelne, eigenständige HTML-Seite. Nach dem Download einfach im Browser öffnen – ohne Installation, Konto oder lokalen Server.

![Levi's Piano School mit Mitlaufender Notenzeile, Klaviatur und Warte-Modus](docs/screenshot.png)

## Was es kann

- **Vollbild-Übefläche:** Notenblatt und Klaviatur teilen sich den ganzen Bildschirm, ohne Bildlauf und für das iPad quer optimiert. Der Teiler zwischen beiden lässt sich ziehen, mit dem Tausch-Pfeil liegt die Klaviatur oben, und das Bedienfeld (Modus, Hände, Tempo, Loop, MIDI) klappt beim Üben ganz weg. Die Notation füllt ihre Fläche mit etwa vier Takten, Zweifinger-Zoom vergrößert sie für schwierige Stellen, und Doppeltipp aufs Notenblatt stellt die automatische Größe wieder her.
- **MIDI öffnen:** `.mid`- und `.midi`-Dateien per Dateiauswahl laden. Die App liest das Originaltempo und Tempowechsel aus der Datei.
- **Klaviatur und Notenblatt:** 61-Tasten-Ansicht, Notenzeile mit Violin- und Bassschlüssel, Einzelhand- oder Beidhand-Ansicht.
- **Warten:** Der Zeiger zeigt die nächste Spielstelle. **Im Takt** läuft er im MIDI-Tempo zur Note und wartet dort; **Frei** akzeptiert auch frühere Anschläge.
- **Legato und Akkorde:** Eine noch gehaltene vorige Taste blockiert die nächste Note nicht. Gemeinsame Töne eines Akkordwechsels dürfen liegen bleiben; wiederholte Noten brauchen einen neuen Anschlag.
- **Tempo und Anhören:** Bei **Start** laufen die Noten stumm mit; **Anhören** erzeugt synchron einen Klavierklang aus derselben MIDI-Datei, auch langsamer, pro Hand und im Loop. Es braucht keinen Audio-Upload und keinen Netzzugriff für die Klangerzeugung.
- **Loop:** Taktbereich per Zahlenfeld oder direkt im Notenblatt wählen.
- **Mitlaufende Zeile:** Der Zeiger bleibt mittig, die Noten laufen von rechts nach links. Wischen scrollt frei mit Schwung; der Taktregler und das Taktfeld springen direkt zu einem Takt. Die Ansicht **Zeilen** zeigt weiterhin klassische Zeilen mit Umbruch.
- **MIDI-Eingang:** Verbindet Web-MIDI-fähige Keyboards. Mehrere Eingänge werden entdoppelt; im Bedienfeld lässt sich unter **MIDI-Eingang** gezielt ein einzelner Eingang wählen. Die Statuszeile zeigt empfangene Note, Kanal und Annahmestatus.

## Schnellstart

Die fertige Seite liegt als einzelne, eigenständige Datei unter [`dist/index.html`](dist/index.html) und kann direkt geöffnet werden. Alternativ den [HTML-Download](https://github.com/Hendrik240298/levis-piano-school/releases/latest/download/levis-piano-school.html) verwenden.

Für Web MIDI am zuverlässigsten über `localhost` starten:

```bash
python3 -m http.server 8080 --directory dist
```

Dann <http://localhost:8080> im Browser öffnen.

### Digitalpiano anschließen

1. Digitalpiano per USB (oder MIDI-Interface) mit dem Gerät verbinden.
2. In der App auf **MIDI verbinden** tippen und die MIDI-Freigabe des Browsers erlauben.
3. Eine MIDI-Datei über **MIDI öffnen** auswählen oder die mitgelieferte Fingerübung nutzen.

Auf dem iPad unterstützt Safari kein Web MIDI. Dort eine Web-MIDI-fähige Browser-App wie **MIDIWeb Browser** verwenden und darin die Seite öffnen. Wenn mehrere MIDI-Eingänge erscheinen, im Bedienfeld unter **MIDI-Eingang** gezielt das Digitalpiano auswählen.

Die Statuszeile im Bedienfeld zeigt zum Beispiel `C5 · Kanal 1 · angenommen` oder `wartet auf …`. Kommt dort trotz Tastendruck keine neue Note an, ist die MIDI-Verbindung oder der gewählte Eingang zu prüfen.

## Server-Modus: Konten, Katalog und Übungsprotokoll

`server/server.mjs` liefert die Seite aus und ergänzt sie um Funktionen für den Betrieb im Netz. Die eigenständige Datei bleibt unverändert; die neuen Knöpfe erscheinen nur, wenn die Seite vom Server kommt.

- **Konten nur mit Einladung:** Bei ausdrücklich aktivierter **Ersteinrichtung** wird das Admin-Konto angelegt (Benutzername + langer, zufälliger Schlüssel). Admins erstellen unter **Verwaltung** Einladungsschlüssel und geben sie weiter. Eingeladene registrieren sich mit Benutzername + Einladungsschlüssel; dieser Schlüssel ist danach ihr Zugangsschlüssel. Anmeldeschlüssel werden nur als Hash gespeichert; nach wiederholten Fehlversuchen greift eine temporäre Sperre.
- **Anmeldung als Barriere:** Die Anmeldung ist eine eigene Vollbildseite; dahinter ist nichts von der Übeseite sichtbar. Nach der Anmeldung öffnet sich die **Katalogseite** (Startseite) mit zwei Kachel-Abschnitten: **Zuletzt gespielt** (persönlich, die letzten 10 geübten Stücke) und **Katalog** (alle Dateien).
- **Katalog:** Angemeldete Nutzer laden über **Hochladen** MIDI-Dateien (`mid`, `midi`, bis 2 MB) und Audio-Dateien (`mp3`, `wav`, `ogg`, `m4a`, `aac`, bis 20 MB) hoch. Alle Angemeldeten sehen die Dateien als Kacheln: Tipp auf eine MIDI-Kachel öffnet das Übepult, Tipp auf eine Audio-Kachel spielt sie direkt in der Kachel ab. Löschen dürfen Admins und die hochladende Person.
- **Übepult (Server-Modus):** Öffnet sich aus dem Katalog und zeigt nur die Übeseite — ohne **MIDI öffnen** und ohne Katalog-Knöpfe; **← Katalog** führt zurück zur Startseite. Das Öffnen eines Stücks wird als „zuletzt gespielt" vermerkt.
- **Weiterüben:** Der letzte bearbeitete Abschnitt lässt sich aus dem Katalog mit Position, Loop, Hand und Tempo weiterüben. Ein normales Öffnen der Stück-Kachel startet dagegen am Anfang. Die Wiedergabe startet nicht von selbst.
- **Übestatistik:** Mit einem verbundenen MIDI-Keyboard protokolliert die App beim geöffneten Stück Anschläge, Loslassen und Sustain — im Wartemodus zusätzlich die erwarteten Töne je Anschlag sowie App-Version und MIDI-Eingänge je Durchlauf. Die Ansicht zeigt Anschläge und geschätzte Übezeit **pro Tag und pro Stück**. Übezeit ist die Summe der Abstände zwischen Anschlägen bis zu 30 Sekunden, keine offene Browserzeit; nur Referenz hören zählt nicht. Tage folgen der lokalen Zeitzone des Browsers.
- **Diagnose-Log:** Seitenfehler, MIDI-Anschlusswechsel und Tonwiedergabe-Fehler werden gesammelt und pro Konto unter `data/diagnostics/` gespeichert (begrenzt auf 2 MiB pro Konto, älteste Einträge zuerst). Einblick per `GET /api/diagnostics` für das eigene Konto. Diagnose-Schreibfehler stören das Üben nie.
- **Übungsdaten exportieren:** JSON mit den eigenen MIDI-Ereignissen und ihren Zeit- und Taktbezügen, bei Bedarf zur eigenen Auswertung oder freiwilligen Weitergabe. Es findet kein automatischer KI-Aufruf statt. Wartemodus-Hinweise sind Beobachtungen, keine Genauigkeitswertung. Nicht bestätigte Schreibvorgänge probiert die Seite erneut; beim Schließen während einer Störung können die letzten ungespeicherten Ereignisse verloren gehen.
- **Feedback:** Der Knopf **Feedback** auf der Katalogseite speichert jeden Eintrag mit Datum und Benutzername in `data/feedback.md`. Admins können die Datei unter **Verwaltung → Feedback ansehen** öffnen.
- **Daten:** Alles liegt im Volume `data/`: `users.json` (Konten und Einladungen), `music.json`, `music/`, `plays.json`, `practice/`, `fingering/` (abgeleiteter Fingersatz-Cache), `fingers.json` (persönliche Fingersatz-Korrekturen), `diagnostics/` (begrenztes Fehler- und Anschluss-Log je Konto), `feedback.md` und `session.key`. Bei einem Upgrade kann die alte `invites.json` als nicht mehr verwendete Datei erhalten bleiben. `data/` gehört nicht ins Git.

### Mit Docker starten

Das Beispiel bindet standardmäßig ausschließlich an `127.0.0.1:8087`; die Daten liegen in `./data`. Die Ersteinrichtung ist standardmäßig deaktiviert und wird nur für die Einrichtung auf einem privaten Host bewusst aktiviert. Für Neuinstallation, Datenübernahme und Zugriff vom iPad siehe [Betrieb und Update](docs/deployment.md). Den App-Port nicht direkt am Router weiterleiten.

## Bedienung

| Bereich | Wirkung |
| --- | --- |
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
| **123 Fingersatz** | Zeigt pro Stück einmal berechnete Fingersatz-Ziffern über dem Violin- und unter dem Basssystem und zugleich auf der jeweils markierten Zieltaste der Klaviatur, auch bei eingeklapptem Bedienfeld und in beiden Notenansichten. Voraussetzung sind eindeutig benannte Handspuren im MIDI; unklare Stellen bleiben leer. Eine Ziffer lässt sich antippen und ändern (1–5 oder zurück zum Vorschlag); eigene Ziffern sind unterstrichen und pro Konto gespeichert. Zum freien Spielen den Schalter einfach abstellen. |
| **⇅ Tauschen** | Legt die Klaviatur über oder unter das Notenblatt. |
| **Zweifinger-Zoom** | Vergrößert oder verkleinert die Noten im Notenfeld; Doppeltipp aufs Notenblatt stellt die automatische Größe wieder her. |
| **Taktregler / Taktfeld** | Springt direkt zu einem Takt; daneben stehen Fortschritt beziehungsweise Zeit, und **Von vorn** springt zum Anfang beziehungsweise Loop-Anfang. |
| **Tastenanschlag** | Bei Akkorden alle erwarteten Tasten zusammen halten. Die vorige Note darf noch gehalten sein. |

## Grenzen

- **Anhören** verwendet einen synthetischen Klavierklang, keine Aufnahme eines akustischen Klaviers. Der Synthesizer erzeugt das, was in der MIDI-Datei steht; fehlenden Fingersatz oder Ausdruck ergänzt er nicht.
- Unterstützt werden Standard-MIDI-Dateien vom Typ 0 und 1 mit PPQ-Taktauflösung, bis 2 MB, 20.000 Noten, 1.500 Takte und 120.000 Notenabschnitte.
- Die Notenschrift ist für die Übungsansicht vereinfacht. Vorzeichen werden als Kreuz oder Auflösungszeichen gezeigt, nicht als Schlüssel-Tonart; enharmonische Schreibweisen werden aus den MIDI-Tönen nicht abgeleitet. Takte mit übergebundenen Noten werden mit Haltebogen dargestellt.
- Die Handaufteilung wird aus Spurnamen wie `Right`/`Left` abgeleitet und sonst anhand der Tonhöhe um C4 geschätzt. MIDI-Dateien selbst enthalten keine Handangabe.
- Web MIDI benötigt einen geeigneten Browser. Safari unterstützt es nicht; Chrome, Edge und andere Chromium-basierte Browser sowie MIDIWeb Browser auf dem iPad können es bereitstellen.
- Die MIDI-Datei bleibt im eigenständigen Betrieb vollständig im Browser. Im Server-Modus werden hochgeladene Katalogdateien dagegen auf dem Server gespeichert und sind für alle Angemeldeten sichtbar.

## Entwicklung

Voraussetzungen: Node.js 22 oder neuer, npm und Python 3 (nur für den optionalen lokalen Server).

```bash
npm ci        # Build-Abhängigkeiten installieren
npm test      # Seite bauen und Tests ausführen
npm run build # nur die eigenständige Seite in dist/index.html bauen
npm run serve # lokal unter http://localhost:8080 ausliefern
```

Browser-Regressionen: `npx playwright install chromium` und nach dem Build `npm run test:browser`.

Die Quelle liegt in `src/`:

| Datei | Inhalt |
| --- | --- |
| `src/index.html` | HTML-Vorlage und Texte |
| `src/styles.css` | Styling und responsive Ansichten |
| `src/core.js` | MIDI-Parser, Notendauern, Tempo, Warte-/Tempo-Logik, Legato, MIDI-Diagnose |
| `src/score.js` | Notensystem, Takt- und Zeilenlayout, Klaviatur |
| `src/audio.js` | Lokale MIDI-Referenzwiedergabe mit Web Audio |
| `src/ui.js` | Browser-Steuerung, Touch/Scrollen, Web MIDI, Import, Diagnose |
| `src/app.js` | Anmeldung, Katalog, Übungsprotokoll und Feedback im Server-Modus |
| `src/assets/` | Bravura-Schriftquelle und Lizenz für die reproduzierbare Glyphen-Erzeugung |
| `server/` | optionaler Host-Modus: Anmeldung, Katalog, Übungsprotokoll (`practice.mjs`), Fingersatz-Cache, Diagnose-Log (`diagnostics.mjs`) |
| `scripts/build.mjs` | baut CSS, JS und Glyphen zu `dist/index.html` zusammen |
| `tests/` | Node-Tests für Kernlogik und Build-Ausgabe |

`dist/index.html` wird nicht von Hand bearbeitet, sondern mit `npm run build` erzeugt. Neue Oberflächentexte sind deutsch; die App ist als eigenständige Datei ohne externe Ressourcen verwendbar.

## Lizenz

Der Anwendungscode steht unter der [MIT-Lizenz](LICENSE). Die eingebetteten Notensymbol-Umrisse stammen aus der Schrift **Bravura 1.392** unter der SIL Open Font License 1.1; Details und Quellen stehen in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) und in der eingebauten Lizenz der erzeugten Seite.
