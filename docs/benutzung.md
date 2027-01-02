# Levi's Piano School benutzen

[Zur Übersicht](../README.md) · [Betrieb und Update](deployment.md)

## Zum ersten Stück

1. Melde dich auf deiner gehosteten Instanz an. Wenn du noch kein Konto hast, brauchst du einen Einladungsschlüssel vom Betreiber. Bei der Registrierung wählst du deinen Benutzernamen; der Einladungsschlüssel ist danach dein Zugangsschlüssel. Admins erstellen Einladungen unter **Verwaltung**.
2. Lade über **Datei hochladen** eine `.mid`- oder `.midi`-Datei hoch, etwa [Morgenlicht](showcase/morgenlicht.mid). Alternativ wähle **MIDI suchen**.
3. Öffne das Stück mit seiner Kachel. Du kannst sofort **Anhören** wählen. Zum Mitspielen per MIDI schließt du ein Digitalpiano an.

## Digitalpiano anschließen

1. Verbinde das Digitalpiano per USB oder MIDI-Interface mit deinem Gerät oder kopple es über Bluetooth-MIDI, sofern dein Gerät und dein Browser die Verbindung unterstützen.
2. Öffne eine Stückkachel oder **Weiterüben**. Die App fordert beim Öffnen MIDI-Zugriff an. Erlaube ihn, wenn der Browser danach fragt. Falls der automatische Zugriff fehlschlägt, tippe im Übepult auf **Klavier freigeben**.
3. Spiele eine Taste. Erst wenn die erste Note ankommt, steht oben **Verbunden**. Diese Note zählt bereits mit. Die Statuszeile zeigt die Note, ihren Kanal und den Annahmestatus, zum Beispiel `C5 · Kanal 1 · angenommen`.

Verwende einen [Browser mit Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess#browser_compatibility), etwa Chrome oder Edge am Rechner. Für eine entfernte Instanz brauchst du im normalen Browser eine [vertrauenswürdige HTTPS-Adresse](deployment.md#https-und-ipad). Safari auf dem iPad bietet kein Web MIDI; dort kommt eine MIDI-fähige Browser-App wie [MIDIWeb Browser](https://apps.apple.com/us/app/midiweb-browser/id6757226617?platform=ipad) infrage. Prüfe die Kombination aus Gerät, Browser und MIDI-Interface direkt am Klavier.

Kommt kein neuer Ton in der Statuszeile an, überprüfe Kabel, Kopplung und Browserfreigabe. Bei mehreren Eingängen erscheint ein Pfeil neben der Verbindungsanzeige. Wähle darüber statt **Automatisch** bei Bedarf den Eingang deines Digitalpianos. Die App versucht, gespiegelte MIDI-Ereignisse mehrerer Eingänge nur einmal zu zählen.

## Katalog und MIDI-Suche

- **Datei hochladen** nimmt Standard-MIDI (`.mid`, `.midi`, bis 2 MiB) und Audio (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`, bis 20 MiB) an. Eine MIDI-Kachel öffnet das Übepult; eine Audio-Kachel spielt die Aufnahme direkt im Katalog ab. Hochgeladene Dateien sind für alle angemeldeten Konten sichtbar. Löschen dürfen die hochladende Person und die Admins.
- **MIDI suchen** sucht in den Titeldaten von Mutopia. Deine Instanz gleicht den eingegebenen Titel mit dem Mutopia-Index ab. Beim Suchen werden weder MIDI noch PDF geladen. **Notenblatt (PDF)** und **Quelle** öffnen externe Seiten oder Dateien zur konkreten Fassung. Über **Hinzufügen** übernimmst du einen Treffer mit genau einer direkten MIDI-Datei; Quelle und Lizenz bleiben auf der Kachel verlinkt. Ausgaben mit einem MIDI-Archiv lassen sich über **Quelle öffnen** ansehen, aber nicht direkt importieren. Auch ohne Mutopia funktioniert der normale Upload.
- **Zuletzt gespielt** zeigt die letzten zehn im eigenen Konto geöffneten Stücke. Die Katalogsammlung darunter ist gemeinsam.

## Im Übepult

Für einen ersten Versuch: **Warten → Frei** wählen, bei Bedarf auf **Rechts** oder **Links** umschalten und die markierten Tasten spielen. Wenn eine Stelle stockt, wähle einen **Loop** und hör dir die Passage an. Das hilft auch ohne angeschlossenes Instrument.

| Bedienelement | Was es tut |
| --- | --- |
| **Warten → Frei / Im Takt** | **Frei** akzeptiert auch frühe Anschläge. **Im Takt** lässt den Zeiger im MIDI-Tempo zur nächsten Spielstelle mitlaufen und wartet dort auf die erwarteten Tasten. Halte die Töne eines Akkords zusammen. Ein gemeinsamer Ton darf beim Akkordwechsel liegen bleiben; wiederholte Töne brauchen einen neuen Anschlag. |
| **Tempo → 25 / 50 / 75 / 100 %** | Bei **Start** laufen die Noten stumm in der gewählten Geschwindigkeit. Ist das Bedienfeld eingeklappt, liegt Start/Pause als Symbol unten beim Taktregler. |
| **Anhören** | Spielt die MIDI-Referenz mit synthetischem Klavierklang im Browser ab. Handwahl, Tempo (im Tempo-Modus) und Loop gelten auch hier. Erneut antippen, um zu stoppen. Dafür ist kein Audio-Upload nötig. |
| **Beide / Links / Rechts** | Zeigt die entsprechende Hand und passt an, welche Töne die App beim Mitspielen erwartet. |
| **Loop** | Wiederholt einen Taktbereich. In **Warten → Frei** springen Notenbild und Zieltasten am Ende gemeinsam zur ersten Spielstelle zurück. In **Im Takt** läuft der Zeiger auch über die Pausen am Übergang. Auf Touchscreens öffnen **Von Takt** und **Bis Takt** dasselbe Ziffernfeld wie der Taktsprung, ohne Bildschirmtastatur. Die Grenzen kannst du auch im Notenblatt wählen. Wenn du das Notenblatt beim Abspielen verschiebst, pausiert die Wiedergabe. |
| **Mitlaufend / Zeilen** | Wähle eine mitlaufende Notenzeile oder klassische Zeilen mit Umbruch. Wische in **Mitlaufend** durch die Noten; in **Zeilen** blätterst du unten. |
| **Taktregler / Taktfeld / Von vorn** | Springe direkt zu einem Takt. **Von vorn** springt zum Anfang des Stücks oder zum Loop-Anfang. |
| **Profil 1–3** | Speichere Modus und Ansicht mit **Profil speichern**. Ohne Speichern bleibt der gespeicherte Stand unverändert. Ein Profilwechsel verändert weder Stückposition noch Loop oder Hand. Gehostet gehören die Profile zum Konto, offline zum Browser. |
| **Bedienfeld einklappen** | Schafft Platz für Noten und die Klaviatur mit 61 Tasten. Die Einstellung bleibt beim nächsten Öffnen erhalten. |
| **Teiler, Noten-/Klaviersymbol und Tauschen** | Ziehe den Teiler (oder nutze seine Pfeiltasten), blende einen Bereich aus oder tausche die Position von Noten und Klaviatur. Ein Bereich bleibt immer sichtbar. Doppeltipp auf den Teiler stellt die Mitte wieder her. |
| **Zweifinger-Zoom** | Vergrößert oder verkleinert die Noten in ihrer Fläche. Doppeltipp auf das Notenblatt stellt die automatische Größe wieder her. |
| **123 Fingersatz** | Blendet im gehosteten Katalogstück bei eindeutig benannten MIDI-Handspuren Vorschläge im Notenbild und auf den Zieltasten ein. Tippe auf die Note, die Ziffer oder `+`, um einen Finger selbst zu setzen. Eigene Ziffern sind unterstrichen und bleiben im Konto gespeichert. **Vorschlag** setzt die Note zurück. Die App kann nachfolgende Vorschläge derselben Hand anpassen. Mehr zum [Fingersatz](fingering.md). |

## Weiterüben und Übestatistik

Geh über **← Katalog** zurück. Sobald die App einen Übungsstand gespeichert hat, erscheint **Weiterüben** für die letzte gespeicherte Stelle. Es stellt Position, Loop, Hand, Modus und Tempo wieder her, ohne selbst abzuspielen. Ein gewöhnlicher Klick auf die Stückkachel startet dagegen am Anfang.

Unter **Übestatistik** findest du die Anzahl der MIDI-Anschläge und die geschätzte Übezeit pro Stück und pro Tag. Für die Tagesgrenze gilt die lokale Zeitzone deines Browsers. Die App zählt Abstände von höchstens 30 Sekunden zwischen Anschlägen zur Übezeit. Referenzwiedergabe und bloßes Offenlassen der Seite zählen nicht. Wiederkehrende Hinweise aus dem Wartemodus können auf einen Takt hinweisen; sie sind keine Bewertung deines Spiels. Hinweise zum Speichern erscheinen im Katalog, nicht beim Spielen.

**Übungsdaten exportieren (JSON)** enthält einzelne Übedurchläufe mit MIDI-Ereignissen und ihren Zeit- und Taktbezügen, darunter Anschläge, Loslassen und Sustain. Die App sendet den Export nicht automatisch an andere Dienste. In der App sieht auch ein anderes Admin-Konto deine Übungsdaten nicht; wer direkten Zugriff auf Server oder Sicherungen hat, kann die Dateien lesen. Bei Speicherproblemen kannst du unter **Übungsspeicher verwalten** erst eine Sicherung herunterladen und dann bewusst den gespeicherten Verlauf samt Fortsetzungspositionen leeren. Nicht bestätigte Schreibvorgänge probiert die Seite erneut; schließt du sie während einer Störung, können die letzten ungespeicherten Ereignisse fehlen. Die [Betriebsdokumentation](deployment.md#übungsdaten) erklärt Speichergrenzen und Sicherung.

Über **Feedback** im Katalog kannst du dem Betreiber etwas melden. Admins sehen den Text mit Kontonamen und Datum unter **Verwaltung → Feedback ansehen**.

## Ohne Server und Grenzen

Die [Offline-HTML](https://github.com/Hendrik240298/levis-piano-school/releases/latest/download/levis-piano-school.html) braucht kein Konto. Sie enthält eine kurze Fingerübung und lädt eigene MIDI-Dateien lokal. Sie bietet keinen gemeinsamen Katalog, kein serverseitiges Weiterüben, keine Übestatistik und keine persönlichen Fingersätze. Wenn Web MIDI beim direkten Öffnen der Datei nicht verfügbar ist, kannst du die [gebaute Datei über localhost bereitstellen](entwicklung.md#build-und-tests).

MIDI-Dateien müssen Typ 0 oder 1 mit PPQ-Taktauflösung sein. Die App unterstützt bis zu 2 MiB, 20.000 Noten, 1.500 Takte und 120.000 Notenabschnitte. Sie übernimmt eindeutige Hand- oder Notenzeilenspuren; sonst schätzt sie die Aufteilung nach Tonhöhe. Das Notenbild übernimmt eine in der MIDI gespeicherte Tonart und gruppiert kurze Noten mit Balken. Ohne Partitur bleiben Schreibweise, Auftakt und Stimmenführung unter Umständen mehrdeutig. Mehr zu den [Notensatzregeln](notensatz.md). **Anhören** vertont das MIDI, nicht eine akustische Aufnahme. Die App erkennt keine Tastenanschläge per Mikrofon und ersetzt keinen Klavierunterricht.
