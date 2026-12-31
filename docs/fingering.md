# Wie der Fingersatz entsteht

MIDI benennt die Tasten und ihre Zeiten. Die App versucht nicht, aus der Tonhöhe auf die Hand zu schließen: Der Fingersatz setzt eindeutig benannte Handspuren voraus. Ein Anker ist eine selbst gewählte Ziffer für einen Ton, keine Regel für die ganze Hand.

## Modell und Quellen

- **Mehrstimmige Phrasen:** Die Grundidee ist der kürzeste Pfad durch eine Folge möglicher Griffe, nach Al Kasimi, Nichols & Raphael, *A Simple Algorithm for Automatic Generation of Polyphonic Piano Fingerings*, ISMIR 2007, §2.[1] Ein Zustand enthält je Hand die neu angeschlagenen und die deutlich gehaltenen Töne. Die Suche kombiniert Kosten im Griff (Spanne, Fingerabstände, schwarze Tasten) und bei der Bewegung zum nächsten Griff. Ein deutlich gehaltener Ton behält dabei seinen Finger. Ein wieder angeschlagener Ton darf den Finger wechseln.
- **Einzelne Melodielinien:** Die bisherige Suche über fünf Finger bleibt für einstimmige Phrasen erhalten. Sie berücksichtigt unter anderem Fingerabstand, Tonwiederholung und Daumenuntersatz. Fingerpaar-spezifische Spannweiten und die Geometrie schwarzer und weißer Tasten sind etablierte Modellierungsmerkmale, siehe Parncutt et al., *An Ergonomic Model of Keyboard Fingering for Melodic Fragments*, Music Perception 1997.[2]
- **Anker:** Frühere Vorschläge sowie bereits gesetzte eigene Ziffern bleiben stehen. Ab der bearbeiteten Stelle wird die betroffene Hand mit der eigenen Ziffer als Vorgabe neu berechnet; das schließt andere neu angeschlagene Töne im gleichen Griff ein. Ohne passende Belegung bleibt der automatische Teil leer. Wird der Griff nach dem Loslassen einer Taste wieder spielbar, kann die Berechnung auch dann neu ansetzen, wenn noch Töne mit eindeutig selbst gesetzten Fingern gehalten werden. Die andere Hand wird nicht geändert. Nur explizite Setzungen werden gespeichert; der gemeinsame Cache enthält weiter nur unpersonalisierte Vorschläge.

Für isolierte Einzeltöne gibt es einen neutralen Vorschlag; eine Melodielinie zeigt auch an schwierigeren Übergängen den günstigsten berechneten Pfad. Bei Mehrklängen sind etwas weitere Griffe als teurere Alternative erlaubt. Derselbe Finger darf dabei nicht zwei Tasten zugleich übernehmen, und sehr weite oder mit den Ankern unvereinbare Griffe bleiben ohne Ziffer. Die Ersatzvorschläge werden wie andere Vorschläge dargestellt. Persönliche Korrekturen bleiben unterstrichen; sie können bei einer späteren Auswertung als Hinweise dienen, ändern aber nicht automatisch die Vorschläge für andere Konten.

Die Kosten und Schwellen im Code sind bewusst vorsichtige App-Heuristiken, keine aus diesen Studien übernommenen Messwerte. Das Modell kennt weder Handgröße noch gewünschte Artikulation und tauscht keine Finger auf bereits gehaltenen Tasten aus. Auch Pianisten können für dieselbe Passage verschiedene brauchbare Fingersätze wählen; Nakamura, Saito & Yoshii untersuchen dies mit mehrfach annotierten Passagen und einem statistischen Modell.[3] Die App lädt kein Modell und keine Musikdaten nach. Technische Tests ersetzen die Probe am Klavier nicht.

[1]: https://ericpnichols.com/papers/KasimiNicholsRaphaelAutomaticFingering.pdf
[2]: https://static.uni-graz.at/fileadmin/_Persoenliche_Webseite/parncutt_richard/Pdfs/PaSlClRaDe97_FingeringModel.pdf
[3]: https://arxiv.org/abs/1904.10237
