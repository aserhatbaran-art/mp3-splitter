# MP3 Split & Convert

Deutsch | [Türkçe](README.tr.md)

Web-App, die MP3-Dateien im Browser in Teile schneidet und andere Audiodateien in MP3 umwandelt: <https://aserhatbaran-art.github.io/mp3-splitter/>

- **Privat:** Die Datei verlässt das Gerät nicht. Es gibt keinen Server und kein Tracking.
- **Verlustfrei geschnitten:** Die Audiodaten einer MP3-Datei werden kopiert und nicht neu kodiert.
- **Genau:** Schnitte sitzen in Playern mit Gapless-Unterstützung samplegenau. Andere Player spielen am Anfang eines Teils rund 0,1 Sekunden zusätzlich.
- **Zweisprachig:** Deutsch und Türkisch, umschaltbar oben rechts. Ohne Auswahl gilt die Sprache des Browsers.
- **Offline:** Als PWA installierbar, funktioniert danach ohne Internet.

## In MP3 umwandeln

Öffne eine andere Audiodatei, wähle die Bitrate (320, 256, 192 oder 128 kbit/s) und lade die MP3-Datei herunter oder schneide sie gleich in Teile. Titel, Interpret, Album und Cover werden übernommen, Kapitelmarken nicht.

- **Formate:** M4A/M4B mit AAC, WAV, FLAC, OGG, Opus, WebM. Nicht möglich sind Apple Lossless (ALAC), WMA, AIFF und kopiergeschützte Dateien.
- **Qualität:** MP3 ist immer verlustbehaftet. Bei 320 kbit/s ist in der Regel kein Unterschied zum Original zu hören. Aus einer kleinen Datei wird durch eine höhere Bitrate keine bessere.
- **Browser:** Außer bei WAV dekodiert der Browser die Datei (WebCodecs). Welche Formate er kann, hängt vom Browser ab; am meisten können Chrome und Edge.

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

Kein Build, keine Installation. Nötig sind Node ab 22 und für die Tests mit Audiodateien ffmpeg.

Einziger fremder Code ist [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) mit dem Encoder [LAME](https://lame.sourceforge.io) (LGPL) in `vendor/mediabunny/`. Er wird erst beim Umwandeln geladen.

```sh
python -m http.server 8123   # http://localhost:8123 ohne Offline-Cache, http://127.0.0.1:8123 mit
npm run sw                   # nach jeder Änderung: Version in sw.js erneuern
npm test
```

Texte stehen in beiden Sprachen in `src/texts.js`.

GitHub Pages liefert den Branch `main` aus. Farben: Konzept „Koralle“ aus dem Palettenlabor.
