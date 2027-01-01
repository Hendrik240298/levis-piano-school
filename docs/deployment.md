# Betrieb und Update

[Zur Übersicht](../README.md) · [Anleitung zum Üben](benutzung.md)

Docker Compose ist der vorgesehene Betrieb für das Übepult mit Katalog und privaten Übungsdaten. Greife aus dem Heimnetz oder über ein privates VPN zu. **Den HTTP-App-Port nicht am Router weiterleiten.** Für normales Browser-Web-MIDI und den Schutz von Anmeldeschlüssel und Sitzung braucht der Browser eine vertrauenswürdige HTTPS-Adresse; ein VPN allein ändert den Browser-Ursprung nicht.

## Neuinstallation auf demselben Rechner

Im App-Checkout, ausgehend von einem **neuen** Datenverzeichnis:

```bash
sudo install -d -m 0700 -o 1000 -g 1000 ./data
ALLOW_SETUP=true docker compose up -d --build
```

Das Beispiel ist nur auf `http://127.0.0.1:8087` erreichbar. Richte das erste Konto dort mit einem zufällig generierten, langen Zugangsschlüssel ein. Die App speichert Zugangsschlüssel als Hash; nach wiederholten Fehlversuchen greift eine temporäre Sperre. Starte unmittelbar nach der Einrichtung ohne Einrichtungsfreigabe neu:

```bash
ALLOW_SETUP=false docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:8087/api/health
```

Der Container läuft ohne Root als UID/GID `1000:1000`. Das Host-Datenverzeichnis muss bereits existieren und für diesen Nutzer zugänglich und beschreibbar sein. Es wird nicht automatisch umgechownt. Die Compose-Variablen `PIANO_DATA_DIR`, `PIANO_BIND_IP` und `PIANO_HOST_PORT` ändern Verzeichnis und Host-Bindung; Container-Port bleibt `8086`.

Danach kannst du unter **Verwaltung** weitere Konten einladen. Für einen ersten Test kannst du ein [Beispiel-MIDI](showcase/README.md#drei-stücke-zum-ausprobieren) in den leeren Katalog hochladen. Der Node-Server benötigt keinen separaten Datenbank- oder Cache-Dienst; der Zustand liegt im gebundenen Datenverzeichnis.

## Bestehenden Stack aktualisieren

1. Prüfen, dass `build` auf den freigegebenen App-Checkout zeigt und `/data` weiterhin exakt dasselbe bestehende Datenverzeichnis verwendet. Router- und Proxy-Konfiguration sind nicht Teil dieses App-Updates.
2. Für eine konsistente Sicherung den App-Dienst stoppen und das **gesamte** Datenverzeichnis in eine geschützte Sicherung kopieren. Es enthält Konten, Sitzungsschlüssel, MIDI-/Audio-Dateien, Spielverlauf, private MIDI-Übungsdaten unter `practice/`, den Fingersatz-Cache unter `fingering/`, persönliche Fingersatz-Korrekturen in `fingers.json`, das Diagnose-Log unter `diagnostics/` (maximal 2 MiB je Konto, älteste Einträge zuerst gekürzt), Archivdaten entfernter Konten unter `retired-accounts/` und Feedback. Nichts davon ins Git übernehmen. Für einen Rollback das alte Image und die Sicherung behalten; bei Datenformatänderungen nicht alte und neue App auf demselben Verzeichnis mischen.
3. In der Stack-Datei Image-Version und Build-Quelle abgleichen, `ALLOW_SETUP` weglassen oder auf `false` setzen und alte Healthcheck-Überschreibungen auf `/api/health` umstellen bzw. entfernen. Die bestehende Datenbindung unverändert übernehmen. Bei einem bestehenden lokalen HTTP-Stack das bisherige Host-IP/Port-Paar beibehalten, `COOKIE_SECURE=false` setzen und kein HTTPS im Container einrichten. Eine abweichende Proxy-Konfiguration ist eine separate Änderung.
4. Im Verzeichnis des bestehenden Stacks: `docker compose config --quiet`, dann `docker compose up -d --build` und `docker compose ps`. Kein `down -v`. Durch den Proxy bzw. auf der privaten Adresse `/api/health` abrufen und danach Anmeldung, vorhandenes Stück, „Zuletzt gespielt“ und Feedback prüfen. Bei einem Fehler Daten nicht zurücksetzen; zuerst Logs und Mount prüfen.

Beim Upgrade von v1.2.0 übernimmt v1.2.1 die Einladungen in `users.json` und ersetzt diese Datei atomar. `invites.json` und `session.key` bleiben erhalten. Für einen Rollback auf v1.2.0 die gesicherte Kopie des **gesamten** Datenbestands zusammen mit dem alten Image verwenden; nicht nur das Image wechseln. Ein Datenverzeichnis darf nur von **einer** laufenden Instanz beschrieben werden. Der Katalog hat standardmäßig eine Obergrenze von 512 MiB und 1.000 Dateien (`MAX_MEDIA_BYTES`, `MAX_MEDIA_FILES`); vorhandene Dateien werden beim Upgrade nicht wegen der Obergrenze gelöscht.

## Mutopia: Suchtreffer und Direktimport

Die Suche zeigt passende Klavierfassungen mit einem MIDI-Link oder einem als MIDI gekennzeichneten Archiv. Die Suche lädt weder MIDI noch PDF. Ein Treffer ist keine Aussage darüber, dass die Datei in die App importiert werden kann.

**Hinzufügen** erscheint für jeden Mutopia-Eintrag mit genau einer direkten MIDI-Datei — unabhängig von der genannten Lizenz, dem Ausgabejahr oder einer Bearbeitung. Die App prüft beim Import erneut, dass die Fassung noch eine direkte MIDI bietet, und speichert erst, wenn der MIDI-Parser und der Notensatz die Datei verarbeiten können. Mutopia verbreitet jede Fassung als freien Download unter der im Eintrag genannten Lizenz (`Public Domain` oder eine Creative-Commons-Lizenz); Lizenz und Quellseite werden mit jedem importierten Stück gespeichert und auf der Katalogkachel als Link zur konkreten Ausgabe angezeigt.

Liegt die Musik nur in einem archivierten MIDI-Satz vor (etwa mehrteilige Werke), bleibt der Treffer über **Quelle öffnen** sichtbar. Die App entpackt solche Archive nicht. Der Upload bereits vorhandener MIDI-Dateien bleibt ein eigener Weg.

## Hinweise und Release-Notizen

Für eine Mitteilung an alle Konten auf dem Docker-Host im **bereits gebundenen Datenverzeichnis** die Datei `announcement.json` hinterlegen (im Container: `/data/announcement.json`). Beispiel:

```json
{
  "id": "update-midi-suche-1",
  "title": "Neu in Levi’s Piano School",
  "text": "Die MIDI-Suche zeigt mehr Fassungen.\n\nViel Spaß beim Üben!"
}
```

Die Datei muss für den Container-Nutzer lesbar sein. Am besten zunächst eine temporäre Datei im selben Verzeichnis schreiben und sie anschließend in `announcement.json` umbenennen. Keine neue Bindung, kein Rebuild und kein Neustart sind nötig. Die App prüft die Datei beim Öffnen des Katalogs nach Anmeldung oder Neuladen und zeigt höchstens eine aktive Meldung als Klartext. Die ID darf bis zu 80 Buchstaben, Ziffern, `-` und `_` enthalten und beginnt alphanumerisch; Tippfehler im Titel oder Text lassen sich bei gleicher ID korrigieren, ohne bei bereits erreichten Konten ein zweites Pop-up zu öffnen. Für eine neue Mitteilung eine neue ID vergeben; zum Abschalten die Datei entfernen. Es gibt keine Warteschlange: Wer eine abgelöste Mitteilung noch nicht gesehen hat, erhält nur die aktuell hinterlegte.

`announcement-receipts.json` verwaltet ausschließlich der Server. Er speichert die Zustellung pro Konto vor der Antwort, damit parallele Tabs dieselbe Mitteilung nicht doppelt öffnen. Bei einem Verbindungsabbruch genau während der Zustellung kann die Meldung ausbleiben. Beide Dateien gehören in die Datensicherung, nicht ins Git.

## Übungsdaten

Seit v1.10.0 liegen gespeicherte Profile in `profiles.json` im selben Datenverzeichnis und gehören zur Sicherung. Die Datei entsteht beim ersten Speichern; bestehende Daten brauchen keine Umwandlung.

Das private Übungsprotokoll hat feste Schutzgrenzen (1 MiB pro Durchlauf, 16 MiB oder 2.048 Durchläufe pro Konto, 32 MiB Speicherreserve für den Host). Ist ein Durchlauf voll, setzt die App die Aufzeichnung in einem neuen Durchlauf fort. Ist das Konto voll, pausiert sie sichtbar; die Person kann unter **Übestatistik** ihre Sicherung herunterladen und danach den gespeicherten Verlauf ausdrücklich leeren. Alte Daten werden nie automatisch gelöscht. Der JSON-Export speichert eine auswertbare Kopie. Nur Betreiber mit Zugriff auf das Datenvolume können die Protokolldateien außerhalb der App lesen; Volume und Sicherung entsprechend schützen.

Beim Entfernen eines Kontos werden dessen Übungsverlauf, Diagnose und persönliche Fingersatz-Korrekturen in `data/retired-accounts/<id>/` abgelegt. Der Server versucht das beim Löschen und nach einem Neustart erneut; schlägt die Sicherung fehl, antwortet die Verwaltung mit `202` und das Konto ist trotzdem abgemeldet und nicht mehr zugänglich. Diese Ablage wird nicht über HTTP ausgeliefert und nicht automatisch gelöscht. Operatoren können sie in einer Sicherung aufbewahren oder bei Bedarf außerhalb der laufenden App kontrolliert entfernen. Das Archiv wird nicht als aktives Konto wiederhergestellt.

Das Diagnose-Log sammelt unter `data/diagnostics/` unter anderem Seiten-, MIDI-Anschluss- und Wiedergabefehler. Über `GET /api/diagnostics` ist nur das Log des eigenen Kontos verfügbar. Fehler beim Schreiben dieses Logs unterbrechen das Üben nicht. Meldungen aus **Feedback** landen mit Kontoname und Datum in `data/feedback.md` und sind in der App nur für Admins sichtbar.

## HTTPS und iPad

Hinter einem HTTPS-Reverse-Proxy `PUBLIC_ORIGIN` auf den exakten externen Ursprung setzen, beispielsweise `https://piano.example.net` (kein Unterpfad). Ohne diese Angabe lehnt der Server schreibende Anfragen über den Proxy mit „Diese Anfrage stammt nicht von dieser Seite.“ ab, weil der Browser-Ursprung nicht der direkten Server-Adresse entspricht.

Der Server akzeptiert den öffentlichen Ursprung zusätzlich zur direkten Server-Adresse: Ein bestehender lokaler HTTP-Stack bleibt im Heimnetz parallel zum HTTPS-Zugriff nutzbar. Dafür `COOKIE_SECURE=false` lassen; das Sitzungs-Cookie wird je Anfrage gesetzt – mit `Secure` für Anfragen vom HTTPS-Ursprung, ohne `Secure` für die direkte Adresse. Nur für reinen TLS-Betrieb ohne lokale HTTP-Adresse `COOKIE_SECURE=true` setzen. HTTP nicht parallel von außen erreichbar lassen. Ersteinrichtung dabei ausgeschaltet lassen und offen kommunizierte Zugangsschlüssel durch neue ersetzen. Setze Zugriffsbeschränkung und Anfragelimits vor die App; das Beispiel ist kein gehärteter öffentlicher Mehrbenutzerdienst.

Öffne im tatsächlich benutzten Browser ein Stück und erlaube den Zugriff, falls der Browser danach fragt. Bei vorhandener Freigabe soll kein weiterer Klick nötig sein; **Klavier freigeben** dient als Rückfall, wenn der automatische Zugriff fehlschlägt. Spiele eine Taste: Erst wenn die Note ankommt, soll oben **Verbunden** stehen. Ein erfolgreicher Gesundheitscheck ist kein MIDI-Test. Auf dem iPad einen Web-MIDI-fähigen Browser bzw. die USB-MIDI-Bridge verwenden; prüfe Legato und schnelle Tonwiederholungen auch am realen Instrument.

## Lokale Entwicklung ohne Container

```bash
npm ci
npm test
HOST=127.0.0.1 DATA_DIR="$(mktemp -d)" ALLOW_SETUP=true npm start
```

Auch hier Einrichtungsfreigabe nur auf dem privaten Rechner und nur bis zur ersten Einrichtung verwenden. Für die optionale Standalone-HTML ist dieser Server nicht nötig.
