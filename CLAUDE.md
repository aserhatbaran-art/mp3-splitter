# MP3-Splitter

Zweck: PWA, die MP3-Dateien rein im Browser verlustfrei in Teile schneidet. Oberfläche auf Deutsch und Türkisch. Kein Server, kein Build, keine Abhängigkeiten.

## Befehle

- Starten: `python -m http.server 8123 --bind 127.0.0.1`
  - `http://localhost:8123`: ohne Service Worker, für die Entwicklung
  - `http://127.0.0.1:8123`: mit Service Worker, für Offline-Tests
- Testen: `npm test` (Node ab 22; Schnitt-Tests brauchen ffmpeg im PATH, sonst werden sie übersprungen)
- Nach jeder Änderung an `index.html`, `manifest.webmanifest`, `src/`, `icons/` oder `sw.js`: `npm run sw`

## Struktur

- `src/core/`: reine Logik ohne DOM, in Node testbar
  - `mp3.js`: Frames suchen (`scanMp3`) und schneiden (`cutMp3`)
  - `id3.js`: Tags und Kapitel lesen, Tag je Teil schreiben
  - `plan.js`: Einteilung in Teile, Zeitliste, CUE, Pausen, Dateinamen
  - `time.js`, `zip.js`, `bytes.js`: Zeitangaben, ZIP, Prüfsummen
- `src/app.js`: Zustand und Verdrahtung der Oberfläche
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

- Der Block `<erzeugt>` in `sw.js` ist generiert. Ohne neuen Hash bekommen Nutzer kein Update; `tests/pwa.test.js` prüft das.
- Die CSP in `index.html` erlaubt nur eigene Dateien: keine CDNs, Inline-Skripte oder Inline-Styles.
- Audiodaten nie komplett in den Speicher laden: `Blob.slice` und `forEachChunk` nutzen (Dateien bis 4 GB).
- Player werten Delay und Padding im Info-Tag nur mit der Kennung `LAME` aus; nicht ändern.
- Die Wiedergabe springt nicht im Original, sondern spielt einen frischen Schnitt. Sprünge sind bei VBR in Chrome ungenau.
- Git-E-Mail: Das Repository ist öffentlich, deshalb die GitHub-noreply-Adresse verwenden.
