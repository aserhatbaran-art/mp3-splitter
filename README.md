# MP3-Splitter

Deutsch | [Türkçe](README.tr.md)

Web-App, die MP3-Dateien im Browser in Teile schneidet: <https://aserhatbaran-art.github.io/mp3-splitter/>

- **Privat:** Die Datei verlässt das Gerät nicht. Es gibt keinen Server und kein Tracking.
- **Verlustfrei:** Die Audiodaten werden kopiert und nicht neu kodiert.
- **Genau:** Schnitte sitzen in Playern mit Gapless-Unterstützung samplegenau. Andere Player spielen am Anfang eines Teils rund 0,1 Sekunden zusätzlich.
- **Zweisprachig:** Deutsch und Türkisch, umschaltbar oben rechts. Ohne Auswahl gilt die Sprache des Browsers.
- **Offline:** Als PWA installierbar, funktioniert danach ohne Internet.

## Teile festlegen

- Von Hand in der Wellenform: Position anklicken, „Hier teilen“, Grenzen ziehen
- Anfang und Ende je Teil eintippen, z. B. `1:02:03,5`, `62:03` oder `1h 2m 3s`
- Automatisch in gleich lange Teile
- Automatisch an Pausen
- Aus einer Zeitliste (`0:00 Intro`) oder CUE-Datei
- Aus Kapitelmarken der MP3-Datei

Tasten: Leertaste spielt ab, `T` teilt an der Position, Pfeiltasten verschieben sie um 1 Sekunde (mit Umschalt 0,1 Sekunden), `Strg+Z` macht rückgängig, `Strg` + Mausrad zoomt.

Titel und Tracknummer werden je Teil gesetzt. Interpret, Album und Cover kommen aus dem Original.

## Entwicklung

Kein Build, keine Abhängigkeiten. Nötig sind Node ab 22 und für die Schnitt-Tests ffmpeg.

```sh
python -m http.server 8123   # http://localhost:8123 ohne Offline-Cache, http://127.0.0.1:8123 mit
npm run sw                   # nach jeder Änderung: Version in sw.js erneuern
npm test
```

Texte stehen in beiden Sprachen in `src/texts.js`.

GitHub Pages liefert den Branch `main` aus. Farben: Konzept „Koralle“ aus dem Palettenlabor.
