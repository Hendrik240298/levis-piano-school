# Levi's Piano School

**Übe am eigenen Digitalpiano die Musik, die du spielen möchtest. In deinem Tempo, ohne Abo und mit deinen Daten auf deinem Server.**

## Warum ich Levi's Piano School gebaut habe

Beim Entwickeln hatte ich meinen Neffen Levi und mich selbst vor Augen. Levi soll ein Stück öffnen und gleich sehen können, welche Taste er zuerst spielen soll. Wenn er für die nächste Note länger braucht, soll die App auf ihn warten.

Wenn ich an einer schwierigen Stelle übe, möchte ich die Noten gut lesen, ein paar Takte wiederholen und am nächsten Tag genau dort weitermachen. Sobald alles eingestellt ist, soll das Bedienfeld aus dem Weg sein. An solchen Details habe ich gefeilt, damit wir uns beide aufs Spielen konzentrieren können. Was uns dabei hilft, möchte ich auch anderen zugänglich machen.

Ein Werkzeug, das ich regelmäßig benutze, möchte ich verstehen und bei Bedarf selbst ändern können. Deshalb ist der Quellcode offen. Du entscheidest, welche Stücke du spielst, und kannst für die Software einen eigenen Server nutzen. Deine Musik bleibt in einem Standardformat, dein Übungsprotokoll kannst du als JSON herunterladen. Dafür brauchst du weder ein Abo noch ein Konto bei einem fremden Anbieter.

## So übst du mit Levi's Piano School

1. **Wähle ein Stück.** Lade ein eigenes MIDI hoch oder suche im Katalog nach einer Klavierfassung bei Mutopia.
2. **Übe die Stelle, die du gerade brauchst.** Hör sie dir an, verlangsame sie oder wiederhole ein paar Takte im Loop. Im Modus **Warten** zeigt die App die nächsten Tasten und wartet auf dich. Du kannst erst eine Hand üben und dann beide zusammen.
3. **Mach beim nächsten Mal dort weiter.** **Weiterüben** bringt dich zu deiner letzten gespeicherten Stelle zurück. In der **Übestatistik** siehst du, was du gespielt hast, und kannst dein Übungsprotokoll als JSON herunterladen.

![Übeansicht mit eingeklapptem Bedienfeld: große Notenzeile und Klaviatur mit markierten Zieltasten](docs/showcase/uebepult-vollbild.png)

## Ausprobieren

- **Selbst hosten:** [Mit Docker Compose einrichten](docs/deployment.md#neuinstallation-auf-demselben-rechner). Das ist die Hauptversion mit gemeinsamem Katalog, Konten auf Einladung sowie persönlichem Wiedereinstieg, Profilen, Fingersätzen und Übestatistik. Für das Mitspielen brauchst du ein MIDI-fähiges Digitalpiano und einen [Browser mit Web MIDI](docs/benutzung.md#digitalpiano-anschließen).
- **Ohne Server reinschauen:** [Offline-HTML herunterladen](https://github.com/Hendrik240298/levis-piano-school/releases/latest/download/levis-piano-school.html) und direkt öffnen. Eine Fingerübung ist dabei; eigene MIDI-Dateien bleiben im Browser. Katalog, **Weiterüben** und **Übestatistik** sind der selbst gehosteten Version vorbehalten.
- **Ein erstes Stück mitbringen:** [Morgenlicht und zwei weitere Beispiel-MIDIs](docs/showcase/README.md) kannst du frei verwenden. Die selbst gehostete App startet mit einem leeren Katalog.

## Ein Blick in die App

Die Bilder zeigen die laufende App mit einem Demo-Konto, frei nutzbaren Beispiel-MIDIs und simulierten Übungsdaten.

### Das Übepult einstellen

Wähle Modus, Hand und Taktbereich im Bedienfeld. Klapp es danach ein, damit Noten und Klaviatur den Platz bekommen, wie oben gezeigt.

![Übepult mit geöffnetem Bedienfeld: Modus Warten, Handwahl, Fingersatz und Loop über Takte 5–8](docs/showcase/uebepult.png)

### Dein Katalog

Alle eingeladenen Konten teilen sich den Katalog. Deine zuletzt gespielten Stücke stehen darüber, damit du nicht durch die ganze Sammlung suchen musst.

![Katalog mit zuletzt gespielten Stücken sowie den Aktionen Datei hochladen, MIDI suchen und Übestatistik](docs/showcase/katalog.png)

### MIDI suchen

Vergleiche bei Mutopia die Fassungen eines Stücks. Du siehst die Quelle und die Lizenz, kannst das passende PDF öffnen, falls es eines gibt, und eine Fassung mit direkter MIDI-Datei gezielt hinzufügen.

![MIDI-Suche nach Gymnopédie mit drei Mutopia-Treffern und Links zu PDF und Quelle](docs/showcase/midi-suche.png)

### Dort weiterüben, wo du aufgehört hast

**Weiterüben** holt deine gespeicherte Position samt Loop, Hand, Modus und Tempo zurück. Die Wiedergabe bleibt aus, bis du sie selbst startest. Über die normale Stückkachel fängst du von vorn an.

![Schaltfläche Weiterüben für Morgenlicht mit dem Loop über Takte 5–8](docs/showcase/weiterueben.png)

### Deine Übestatistik

Sie zeigt Anschläge und geschätzte Übezeit pro Tag und pro Stück. Anhören allein zählt nicht. Nur dein Konto sieht diese Daten in der App; den JSON-Export behältst du oder gibst ihn selbst weiter.

![Übestatistik mit Beispielwerten pro Tag und Stück sowie dem Link zum JSON-Export](docs/showcase/uebestatistik.png)

## Was die App heute ist

Levi's Piano School ist ein Übepult für Stücke, die du selbst auswählst. Es gibt keinen vorgegebenen Lehrplan, keinen kostenpflichtigen Musikkatalog und keine Bewertung per KI. Die App liest MIDI vom Digitalpiano, nicht den Klang eines akustischen Klaviers. Die Notenschrift wird aus MIDI erzeugt und ist zum Üben vereinfacht.

## Dokumentation

| Ich möchte … | Hier steht, wie es geht |
| --- | --- |
| mein Klavier anschließen, ein Stück hinzufügen oder die Bedienung nachschlagen | [Benutzung](docs/benutzung.md) |
| die App einrichten, aktualisieren oder meine Daten sichern | [Betrieb und Update](docs/deployment.md) |
| die Beispiel-MIDIs nutzen oder die Screenshots nachstellen | [Showcase](docs/showcase/README.md) |
| verstehen, wie die Fingersatzvorschläge entstehen | [Fingersatz](docs/fingering.md) |
| wissen, was sich als Nächstes lohnt | [Roadmap](docs/roadmap.md) |

## Entwicklung

Die [Entwicklungsanleitung](docs/entwicklung.md) beschreibt den Build, den lokalen Testbetrieb und die wichtigsten Dateien.

## Lizenz

Der Anwendungscode steht unter der [MIT-Lizenz](LICENSE). Die Notensymbole stammen aus **Bravura 1.392** (SIL Open Font License 1.1); siehe [Drittlizenzen](THIRD_PARTY_NOTICES.md). Für die [Showcase-MIDIs](docs/showcase/README.md) gilt CC0 1.0; externe Stücke behalten ihre jeweilige Lizenz.
