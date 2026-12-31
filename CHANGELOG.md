# Changelog

## 1.10.2 – 2026-12-31

- **Direkt spielen:** Beim Öffnen eines Stücks oder mit **Weiterüben** startet der MIDI-Zugriff mit demselben Tipp. Eine vorhandene Freigabe erfordert keinen weiteren Klick; **Klavier freigeben** erscheint nur, wenn der automatische Zugriff fehlschlägt.
- **Kompaktere Übeansicht:** **Taste spielen** steht unauffällig beim Verbindungsstatus und verschwindet nach der ersten empfangenen Note. Nur bei mehreren Eingängen erscheint daneben ein Pfeil für die Eingangsauswahl, ohne zusätzliche Zeile.
- Die Fußzeile im Übepult entfällt. Die Version bleibt auf der Anmeldung und im Katalog sichtbar.

## 1.10.1 – 2026-12-31

- **Klavierverbindung:** Bei bereits erteilter Browser-Freigabe hört das Übepult automatisch auf das Klavier. Andernfalls erscheint **Klavier freigeben**.
- **Verbunden** erscheint erst, wenn eine Note am Übepult ankommt. Der erste Anschlag zählt fürs Üben. Portnamen und Eingangsauswahl bleiben im Bedienfeld unter **MIDI-Eingang**; virtuelle Eingänge allein gelten nicht als verbunden.
- Meldet der Browser, dass der bestätigte Eingang weg ist, springt die Anzeige zurück. Nach dem Wiederanschließen bestätigt erst die nächste Note die Verbindung.

## 1.10.0 – 2026-12-30

- **Profil 1–3:** Übemodus, Tempo, Notenansicht, Fingersatz-Anzeige und Aufteilung des Übepults als persönliche Einstellungen speichern. Alle drei starten gleich. Änderungen überschreiben ein Profil erst mit **Profil speichern**.
- Der Wechsel hält die Übestelle, Hand und Schleife fest und startet keine Wiedergabe. **Weiterüben** stellt seine gespeicherten Übungseinstellungen weiterhin wieder her.
- Im Docker-Betrieb bleiben die Profile pro Konto gespeichert. In der Offline-Datei bleiben sie im Browser.

## 1.9.1 – 2026-12-30

- **Fingersatz auch ohne automatischen Vorschlag:** Bei einer Einzelnote ohne Ziffer erscheint jetzt ein `+`. Die Note oder das `+` öffnet denselben Fingerdialog; die manuelle Wahl wird wie jeder andere Anker gespeichert und wirkt auf die folgenden Vorschläge. **Vorschlag** stellt wieder den leeren Ausgangszustand her.
- Die Noteneingabe hat eine eigene Touchfläche und ist per Tastatur bedienbar. Akkorde und reine Fortsetzungsstimmen übergebundener Noten bleiben davon ausgenommen; nur die Stimme mit dem tatsächlichen Anschlag ist editierbar.
- Das Speicherformat und die automatischen Grundregeln bleiben unverändert. Bestehende Stücke und Fingersatz-Korrekturen funktionieren ohne Umwandlung.

## 1.9.0 – 2026-12-30

- **Fingersatz mit Ankern:** Eine selbst gewählte Ziffer wird jetzt zum Ausgangspunkt für die folgenden Vorschläge derselben Hand und Phrase. Frühere Noten bleiben unverändert; spätere eigene Ziffern bleiben weitere feste Anker. Beim Zurückkehren zum Vorschlag wird die betroffene Folge wieder automatisch berechnet.
- Nur die tatsächlich gewählten Ziffern werden als persönliche Korrekturen gespeichert und unterstrichen. Neu berechnete Folgeziffern bleiben automatische Vorschläge. Der gemeinsame Fingersatz-Cache und das Speicherformat `data/fingers.json` bleiben kompatibel.
- Server und Browser verwenden dieselbe Fingersatz-Logik aus `src/fingering.js`; die bisherige Reihenfolge von Korrekturen und der Schutz vor verspäteten Antworten bleiben bestehen.

## 1.8.0 – 2026-12-30

- Docker Compose ist jetzt der klare Schwerpunkt von README, Betriebsanleitung und Release. Die einzelne HTML-Datei bleibt als Offline-Download verfügbar. CI prüft die gehostete Einrichtung und einen Neustart ohne erneute Einrichtung im schreibgeschützten Container.
- **Übepult verlässlicher:** Wischen und Bereichswechsel behalten die genaue Taktposition; Pausen im stillen Tempo und im Takt bestätigte frühe Anschläge werden gespeichert. „Weiterüben“ ordnet Stücke nach Übezeit statt nach Ankunftszeit der Speicherung.
- **Übungsdaten und Diagnose:** Erwartete Töne werden vollständig gespeichert. Volle Durchläufe werden in einem neuen Durchlauf fortgesetzt; bei vollem Konto gibt es eine sichtbare Sicherung und bewusstes Leeren. Protokoll- und Diagnoseschreibvorgänge bleiben auch nach einem Kontowechsel im selben Browser dem ursprünglichen Konto zugeordnet.
- **Konten entfernen:** Übungsverlauf, Diagnose und persönliche Fingersatz-Korrekturen eines gelöschten Kontos werden nach `data/retired-accounts/` verschoben statt im aktiven Datenbestand stehen gelassen. Der Vorgang wird bei einem Neustart fortgesetzt.
- **Fingersatz:** Verspätete Antworten oder Speicherungen verändern nicht mehr das falsch geöffnete Stück; aufeinanderfolgende Korrekturen derselben Note bleiben geordnet. Ein beschädigter Fingersatz-Speicher blockiert nicht mehr Anmeldung und Üben. Der Schalter bleibt in der Klaviatur-Ansicht erreichbar; widersprüchliche Ziffern beider Hände werden auf der gemeinsamen Taste nicht stillschweigend zu einer Ziffer.
- **Anhören:** Der Pedalausklang am Stückende bleibt hörbar, der Stimmenbegrenzer verwirft keine fällige Note unnötig, und eine unterbrochene Tonwiedergabe lässt sich nach der Meldung sauber neu starten.

## 1.7.0 – 2026-12-30

- **Übungsprotokoll mit Erwartungshorizont:** Jeder Anschlag im Wartemodus protokolliert jetzt zusätzlich, **welche Töne die App an dieser Stelle erwartet hat**. Damit lässt sich später belegen, ob ein „falsch“ am Spieler oder an der App lag. Jeder Durchlauf nennt zudem App-Version und verbundene MIDI-Eingänge (`context`); der JSON-Export trägt jetzt Version 2 mit erweitertem Feldschema.
- **Diagnose-Log:** Seitenfehler, abgefangene Versprechens-Fehler, MIDI-Anschlusswechsel (Eingangsliste und Auswahl) und Tonwiedergabe-Fehler landen gesammelt unter `data/diagnostics/<Konto>.jsonl` — bewusst begrenzt auf 2 MiB pro Konto (älteste Einträge werden zuerst gekürzt), privat je Konto und per `GET /api/diagnostics` einsehbar. Diagnose darf das Üben nie blockieren: Schreibfehler bleiben stumm.
- Zusammen mit den persönlichen Fingersatz-Korrekturen und dem Feedback ergibt das eine belastbare Grundlage, um Regeln und Übeverhalten gezielt — statt blind — zu verbessern.

## 1.6.0 – 2026-12-30

- **Eigene Fingersatzziffern:** Jede Ziffer im Notenbild ist antippbar — wähle 1–5 oder kehre zum automatischen Vorschlag zurück. Eigene Ziffern sind unterstrichen, gelten pro Stück und Konto und überleben Neustart und Neuladen. Der gespeicherte Vorschlag selbst bleibt unverändert; mit dem Löschen des Stücks verschwinden auch seine Korrekturen (`data/fingers.json`).
- Die eigenen Korrekturen sind zugleich die Grundlage, um die automatischen Regeln später gezielt nachzjustieren, statt blind an den Kosten zu drehen.

## 1.5.1 – 2026-12-30

- Die Fingersatz-Ziffer steht jetzt auch **auf der jeweils markierten Zieltaste** der Klaviatur — unter demselben „123“-Schalter, im Warte- wie im Tempo-Modus. Sie erscheint nur auf der Taste, die gerade dran ist, und verschwindet mit dem Ausschalten der Vorschläge. Auf schwarzen Tasten in heller Schrift, ohne Überlappung mit Notennamen oder Nachbarflächen.

## 1.5.0 – 2026-12-30

- **Fingersatz-Vorschläge** im Server-Modus: Der kleine „123“-Schalter in der Trennleiste blendet Fingersatz-Ziffern über dem Violin- und unter dem Basssystem ein. Der Server berechnet sie pro Stück einmalig aus dem MIDI und speichert das Ergebnis unter `data/fingering/`.
- Voraussetzung sind eindeutig benannte Handspuren (Tracknamen wie `Right Hand` / `Left Hand`). Ohne sie, bei Akkorden oder unsauberen Passagen bleibt die Stelle leer statt eine fragwürdige Ziffer zu zeigen. Die Ziffern sind ein Vorschlag zum Ausblenden vor dem freien Spielen; das Übepult bewertet weiterhin nur die gespielte Taste, nicht den Finger.

## 1.4.1 – 2026-12-30

- In der Übersicht lassen sich Notenblatt und Klaviatur über zwei kleine Symbole in der Trennleiste einzeln ausblenden. Die Auswahl bleibt im Browser gespeichert; beim Einblenden kehrt die bisherige Aufteilung zurück.
- **Weiterüben** im Katalog verwendet wieder den dunkelgrünen Button-Hintergrund. Lange Stücktitel brechen auf kleinen Bildschirmen um.

## 1.4.0 – 2026-12-30

- **Anhören** erzeugt synchronen Klavierklang aus dem MIDI, auch bei Tempoänderungen, für einzelne Hände und im Loop. Stummes Mitspielen bleibt möglich.
- **Weiterüben** stellt im Server-Modus die letzte Übungsstelle mit Schleife, Hand, Modus und Tempo wieder her.
- Das private MIDI-Protokoll liefert **Übezeit und Anschläge pro Tag und pro Stück**. Einzelne Durchläufe und ihre Ereignisse stehen im optionalen JSON-Export; es wird nichts automatisch an einen KI-Dienst gesendet.
- Neue Übungsdaten liegen getrennt unter `data/practice/`; bestehende Konten, Katalogdateien und „Zuletzt gespielt“ bleiben erhalten. Siehe [Roadmap](docs/roadmap.md) und [Betrieb und Update](docs/deployment.md).

## 1.2.3 – 2026-12-29

- `PUBLIC_ORIGIN` wird neben der direkten Server-Adresse als zusätzlicher Ursprung akzeptiert. Anmeldung und Sitzung funktionieren damit hinter einem HTTPS-Reverse-Proxy und im Heimnetz parallel; ohne die Angabe lehnte der Server schreibende Anfragen über den Proxy mit „Diese Anfrage stammt nicht von dieser Seite.“ ab.
- Das Sitzungs-Cookie wird je Anfrage gesetzt – mit `Secure` für Anfragen vom HTTPS-Ursprung, ohne `Secure` für die direkte HTTP-Adresse. `COOKIE_SECURE=true` erzwingt weiterhin `Secure` für alle Anfragen. Kein Wechsel des Speicherformats gegenüber v1.2.2.

## 1.2.2 – 2026-12-29

- Anmeldung und Katalog zeigen die Version des tatsächlich ausgelieferten Builds. Kein Wechsel des Speicherformats gegenüber v1.2.1.

## 1.2.1 – 2026-12-29

- Verspiegelte MIDI-Eingänge halten Anschlag und Loslassen zusammen. Wiederholte Noten bleiben spielbar, auch wenn die Eingänge beim Loslassen in anderer Reihenfolge liefern.
- **Warten / Im Takt** berücksichtigt Pausen nach Taktsprüngen, beim Wischen und am Loop-Übergang. Die Annahme hängt nicht davon ab, ob der nächste Takt schon gezeichnet ist.
- Im Server-Modus bleibt das Übepult bis zur Anmeldung verborgen. Nur erfolgreich geöffnete Partituren landen in „Zuletzt gespielt“; ein Fehler im Verlauf blockiert das Üben nicht. Zurück zum Katalog stoppt die Wiedergabe. Audio-Kacheln starten die Wiedergabe direkt.
- Fehlgeschlagene oder beschädigte Datenzugriffe werden nicht mehr als leerer Datenbestand behandelt. Konten und Einladungen werden zusammen gespeichert; bestehende Alpha-Daten werden beim Start übernommen. Vor dem Update das gesamte Datenverzeichnis sichern.
- Der Container läuft ohne Root und prüft seine Betriebsbereitschaft über `/api/health`. CI prüft die HTML-Datei in Chromium und startet das Docker-Image mit Testdaten.

## 1.2.0 – 2026-12-29

Neue Server-Startseite: Anmeldung als Vollbild-Barriere, danach eine Katalogseite mit Kacheln statt einer Dialogliste; das Übepult öffnet sich erst auf Tipp auf ein Stück und zeigt nur noch die Übeseite.

- **Anmeldung:** Eigene Vollbildseite; hinter der Anmeldung ist nichts von der Übeseite sichtbar.
- **Katalogseite (Startseite nach der Anmeldung):** Abschnitt **Zuletzt gespielt** (persönlich, bis zu 10 zuletzt geübte Stücke) und Abschnitt **Katalog** (alle Dateien), jeweils als Kacheln mit Name, Kennzeichen MIDI/Audio und Angaben. Oben: **Hochladen**, **Feedback**, **Verwaltung** (nur Admins), **Abmelden**.
- **Übepult im Server-Modus:** Öffnet sich beim Tipp auf eine MIDI-Kachel; ohne **MIDI öffnen**, ohne Demo-Knopf und ohne Katalog-Knöpfe. **← Katalog** führt zurück. Audio-Kacheln spielen direkt in der Kachel.
- **Spielverlauf:** `POST /api/plays` und `GET /api/recent` je Nutzer (`data/plays.json`, maximal 500 Einträge, 10 zuletzt unterschiedliche Stücke).
- Die eigenständige HTML-Datei bleibt unverändert nutzbar (Demo, MIDI öffnen, lokale Dateien).

## 1.1.0 – 2026-12-29

Server-Modus für den Betrieb im Heimnetz: Konten, geteilter Katalog und Feedback. Die eigenständige HTML-Datei bleibt unverändert nutzbar; die neuen Funktionen erscheinen nur, wenn die Seite über `server/server.mjs` ausgeliefert wird.

- **Konten nur mit Einladung:** Benutzername und ein langer Zugangsschlüssel. Ersteinrichtung legt das Admin-Konto an; Admins erzeugen Einladungsschlüssel, die beim Registrieren zum persönlichen Zugangsschlüssel werden. Schlüssel werden nur als SHA-256-Hash gespeichert; Anmeldung mit HttpOnly-Sitzungscookie und Fehlversuchs-Sperre.
- **Geteilter Katalog:** Angemeldete Nutzer laden MIDI- (`mid`, `midi`, bis 2 MB) und Audio-Dateien (`mp3`, `wav`, `ogg`, `m4a`, `aac`, bis 20 MB) hoch. Alle Angemeldeten sehen, üben (MIDI) oder hören (Audio) die Dateien; Löschen dürfen Admins und die hochladende Person.
- **Feedback:** Knopf im Hauptmenü; Einträge landen als Markdown in `data/feedback.md` (Datum, Benutzer, Text) für die spätere Auswertung. Admins können die Datei im Katalog unter „Verwaltung“ ansehen.
- **Betrieb:** `server/` ohne npm-Abhängigkeiten, `Dockerfile` (mehrstufig, unprivilegierter Prozess) und `compose.yaml` mit Datenvolume `./data`.
- Tests: Server-Endtests für Einrichtung, Sperre, Einladungen, Katalog und Feedback (`tests/server.test.cjs`).

## 1.0.1 – 2026-12-29

- Warte-Modus bewertet nur die erwarteten Töne: Zusätzlich gehaltene oder gleichzeitig angeschlagene Tasten blockieren die nächste Note bzw. den Akkord nicht mehr.

## 1.0.0 – 2026-12-29

Erste veröffentlichte Version von Levi's Piano School.

- Einzelne HTML-Datei ohne externe Abhängigkeiten; MIDI-Dateien bleiben im Browser.
- MIDI-Import (Typ 0/1), Originaltempo und Tempowechsel, Notenansicht mit Violin- und Bassschlüssel, Handfilter und 61-Tasten-Klaviatur.
- Warte-Modus mit **Im Takt** und **Frei**, Legato- und Akkordanerkennung sowie automatischen Haltebögen über Taktstriche.
- Tempo-Wiedergabe mit 25 %, 50 %, 75 % und 100 %.
- Mitlaufende Notenzeile mit Schwung-Scrollen, Wischsteuerung, Taktregler, Taktnummer-Eingabe und Loops.
- Web-MIDI-Unterstützung mit Diagnosezeile und Eingangsauswahl; verspiegelte MIDI-Eingänge werden entdoppelt.
