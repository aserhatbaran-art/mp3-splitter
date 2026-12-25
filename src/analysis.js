import { cutMp3 } from './core/mp3.js';

export const BIN_SECONDS = 0.02;
const CHUNK_SECONDS = 60;
const PARALLEL = 3;
// Niedrige Rate spart Speicher; ältere Browser kennen 8 kHz nicht.
const DECODE_RATES = [8000, 22050, 44100];

/**
 * Dekodiert die Datei in Abschnitten und liefert die Spitzenpegel je 20 ms.
 * So bleibt der Speicherbedarf auch bei stundenlangen Dateien klein.
 * Nicht dekodierbare Abschnitte bleiben NaN.
 */
export function startAnalysis(info, { signal, onProgress }) {
  const bins = Math.ceil(info.duration / BIN_SECONDS);
  const peaks = new Float32Array(bins).fill(NaN);
  const chunkCount = Math.ceil(info.duration / CHUNK_SECONDS);
  const context = createContext();
  let next = 0;
  let done = 0;
  let failed = 0;
  let loudest = 0;

  const worker = async () => {
    while (next < chunkCount && !signal.aborted) {
      const index = next++;
      const start = index * CHUNK_SECONDS;
      try {
        const cut = await cutMp3(info, start, Math.min(info.duration, start + CHUNK_SECONDS));
        const audio = await context.decodeAudioData(await cut.arrayBuffer());
        loudest = Math.max(loudest, writePeaks(audio, peaks, Math.round(start / BIN_SECONDS)));
      } catch (error) {
        console.warn(`Abschnitt ${index} nicht dekodierbar`, error);
        failed++;
      }
      done++;
      if (!signal.aborted) onProgress(done / chunkCount, loudest);
    }
  };
  const finished = Promise.all(Array.from({ length: PARALLEL }, worker)).then(() => ({ failed, chunkCount }));
  return { peaks, finished };
}

function createContext() {
  for (const rate of DECODE_RATES) {
    try {
      return new OfflineAudioContext(1, 1, rate);
    } catch (error) {
      if (rate === DECODE_RATES.at(-1)) throw error;
    }
  }
}

function writePeaks(audio, peaks, offset) {
  const perBin = audio.sampleRate * BIN_SECONDS;
  const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
  const limit = Math.min(CHUNK_SECONDS / BIN_SECONDS, peaks.length - offset);
  let loudest = 0;
  for (let bin = 0; bin < limit; bin++) {
    const from = Math.floor(bin * perBin);
    const to = Math.min(audio.length, Math.floor((bin + 1) * perBin));
    if (from >= to) break;
    let max = 0;
    for (const data of channels) {
      for (let i = from; i < to; i++) {
        const value = Math.abs(data[i]);
        if (value > max) max = value;
      }
    }
    peaks[offset + bin] = max;
    if (max > loudest) loudest = max;
  }
  return loudest;
}
