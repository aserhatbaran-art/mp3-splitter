# Mediabunny 1.66.8 mit LAME 3.100

Fremder Code, unverändert übernommen bis auf eine Stelle. Er wird erst geladen, wenn jemand eine Datei umwandelt.

| Datei | Paket auf npm | SHA-256 des Originals (Base64) |
|---|---|---|
| `mediabunny.min.mjs` | `mediabunny` | `43kr21j26o3j10ows4AFdmGnYhRHpU3yEJCgs8jajYs=` |
| `mediabunny-mp3-encoder.min.mjs` | `@mediabunny/mp3-encoder` | `aNFxtNagUTDWv/TBqHdTspKlycBmCX+uCav4aFQW62w=` |
| `mediabunny-mp3-encoder.worker.js` | `@mediabunny/mp3-encoder` | `Keg+h13Yxk0FVzY5UqdcUQVAFKQmEhAfMkoqLPkSfTg=` |

**Änderung:** In `mediabunny-mp3-encoder.min.mjs` steht `from"./mediabunny.min.mjs"` statt `from"mediabunny"`. Browser finden das Modul sonst nur über eine Import-Map, und die verbietet die CSP.

**Lizenzen:** Mediabunny steht unter der MPL-2.0 (`LICENSE`), Quellcode: <https://github.com/Vanilagy/mediabunny>. Der Encoder enthält LAME 3.100, unverändert, unter der LGPL (`LICENSE-LAME`, `LICENSE-LAME-COPYING`), Projektseite: <https://lame.sourceforge.io>.

- Quellcode von LAME: <https://sourceforge.net/projects/lame/files/lame/3.100/lame-3.100.tar.gz> (SHA-256 laut Mediabunny `ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e`)
- Bauanleitung, auch für ein geändertes LAME: <https://cdn.jsdelivr.net/npm/@mediabunny/mp3-encoder@1.66.8/README.md>

**Aktualisieren:** Dateien von `https://cdn.jsdelivr.net/npm/<paket>@<version>/dist/bundles/` laden, Prüfsummen mit `https://data.jsdelivr.com/v1/packages/npm/<paket>@<version>?structure=flat` vergleichen, Import anpassen, Tabelle ändern, `npm run sw`, `npm test`.
