# MP3 Split & Convert

Zweck: PWA, die rein im Browser MP3-Dateien verlustfrei in Teile schneidet und andere Audiodateien in MP3 umwandelt. Oberfläche auf Deutsch und Türkisch. Kein Server, kein Build, keine npm-Installation; einziger fremder Code liegt fest in `vendor/`.

## Befehle

- Starten: `python -m http.server 8123 --bind 127.0.0.1`
  - `http://localhost:8123`: ohne Service Worker, für die Entwicklung
  - `http://127.0.0.1:8123`: mit Service Worker, für Offline-Tests
- Testen: `npm test` (Node ab 22; Schnitt- und Umwandlungstests brauchen ffmpeg im PATH, sonst werden sie übersprungen)
- Nach jeder Änderung an `index.html`, `manifest.webmanifest`, `src/`, `icons/`, `vendor/` oder `sw.js`: `npm run sw`

## Struktur

- `src/core/`: reine Logik ohne DOM, in Node testbar
  - `mp3.js`: Frames suchen (`scanMp3`) und schneiden (`cutMp3`)
  - `id3.js`: Tags und Kapitel lesen, Tag je Teil schreiben
  - `convert.js`: Audiodatei öffnen (`openAudio`) und in MP3 umwandeln (`convertToMp3`); `resample.js`: Abtastrate umrechnen
  - `plan.js`: Einteilung in Teile, Zeitliste, CUE, Pausen, Dateinamen
  - `time.js`, `zip.js`, `bytes.js`: Zeitangaben, ZIP, Prüfsummen
- `src/app.js`: Zustand und Verdrahtung der Oberfläche
- `src/convert-view.js`: Ansicht „In MP3 umwandeln“
- `vendor/mediabunny/`: Mediabunny und LAME, wird erst beim Umwandeln geladen; Herkunft, Prüfsummen und Aktualisierung in der README dort
- `src/texts.js`: alle sichtbaren Texte (de, tr); `src/i18n.js`: Sprachwahl, `t()`, `translate()`
- `src/waveform.js`, `src/tape.js`: Wellenform und Zeichnen; `src/hero.js`: Startbild
- `src/analysis.js`: Spitzenpegel in 60-Sekunden-Abschnitten; `src/player.js`: Wiedergabe
- `sw.js`, `src/pwa.js`: Offline-Betrieb und Updates
- `scripts/sw-version.js`: trägt Dateiliste und Hash in `sw.js` ein

## Konventionen

- ES-Module, 2 Leerzeichen, einfache Anführungszeichen, private Felder mit `#`
- Kommentare und Testnamen auf Deutsch, Bezeichner auf Englisch
- Sichtbare Texte nie direkt in Code oder HTML: Schlüssel in `src/texts.js` für beide Sprachen anlegen, im HTML `data-i18n` bzw. `data-i18n-attr`, im Kern `new UserError('schlüssel', params)`
- Meldungen als `{ key, params }` weiterreichen, damit sie beim Sprachwechsel neu übersetzt werden
- Farben nur über die Tokens am Anfang von `src/styles.css` (Farbkonzept `koralle`)
- Teile sind unveränderliche Objekte `{ id, name, start, end }` in Sekunden; Änderungen laufen über `commit()` in `app.js`, sonst fehlt „Rückgängig“

## Achtung

- Die App hieß früher „MP3-Splitter“. Repository, Adresse, Cache-Präfix in `sw.js` und Schlüssel in `i18n.js` heißen weiter `mp3-splitter`: Sonst verlieren Nutzer Installation, Lesezeichen und Spracheinstellung.
- Der Block `<erzeugt>` in `sw.js` ist generiert. Ohne neuen Hash bekommen Nutzer kein Update; `tests/pwa.test.js` prüft das.
- Die CSP in `index.html` erlaubt nur eigene Dateien: keine CDNs, Inline-Skripte oder Inline-Styles.
- LAME (WebAssembly) läuft nur im Worker `mediabunny-mp3-encoder.worker.js`. Für ihn gilt die CSP der Seite nicht, deshalb braucht sie kein `wasm-unsafe-eval`.
- MP3 ist verlustbehaftet: In Texten nur das Schneiden „verlustfrei“ nennen, nie das Umwandeln.
- Mediabunny rechnet Abtastraten nur linear um (Störtöne); dafür `Resampler` verwenden.
- Audiodaten nie komplett in den Speicher laden: `Blob.slice` und `forEachChunk` nutzen (Dateien bis 4 GB).
- Player werten Delay und Padding im Info-Tag nur mit der Kennung `LAME` aus; nicht ändern.
- Die Wiedergabe springt nicht im Original, sondern spielt einen frischen Schnitt. Sprünge sind bei VBR in Chrome ungenau.
- Git-E-Mail: Das Repository ist öffentlich, deshalb die GitHub-noreply-Adresse verwenden.
