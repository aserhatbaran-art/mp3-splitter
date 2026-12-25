import { ascii, crc16, forEachChunk, readBytes } from './bytes.js';

/*
 * Verlustfreier MP3-Schnitt.
 *
 * MP3 besteht aus Frames von ca. 26 ms. Ein Frame darf Daten in vorherigen Frames ablegen
 * ("Bit-Reservoir") und überlappt beim Dekodieren mit seinem Vorgänger. Ein naiver Schnitt an
 * Frame-Grenzen beginnt deshalb mit einem Aussetzer. Hier entsteht jedes Teil aus:
 *
 *   Info-Frame   Anzahl Frames, Sprungtabelle und Anzahl der Samples, die der Player am Anfang
 *                und Ende verwirft (LAME-Tag). Dadurch ist der Schnitt samplegenau.
 *   Vorlauf      stummer Frame, der die fehlenden Reservoir-Bytes enthält
 *   Originaldaten ab ein bis zwei Frames vor dem Schnitt, unverändert kopiert
 */

const BITRATES = {
  mpeg1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  mpeg2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SAMPLE_RATES = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};
const DECODER_DELAY = 529;
const INFO_TAG_SIZE = 156;
const MAX_SIZE = 0xffffffff;
const GIVE_UP_AFTER = 1 << 20;
const HARMLESS_TAIL = 4096; // unvollständiger letzter Frame oder unbekannter Tag
const WINDOW = 1 << 22;

export class Mp3Error extends Error {}

export function parseHeader(b, p) {
  if (b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[p + 1] >> 3) & 3;
  const layer = (b[p + 1] >> 1) & 3;
  const bitrateIndex = b[p + 2] >> 4;
  const rateIndex = (b[p + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15) return null;
  if (rateIndex === 3 || (b[p + 3] & 3) === 2) return null;

  const mpeg1 = version === 3;
  const mono = b[p + 3] >> 6 === 3;
  const sampleRate = SAMPLE_RATES[version][rateIndex];
  const bitrate = (mpeg1 ? BITRATES.mpeg1 : BITRATES.mpeg2)[bitrateIndex];
  return {
    version,
    mpeg1,
    sampleRate,
    bitrate,
    channels: mono ? 1 : 2,
    samples: mpeg1 ? 1152 : 576,
    size: Math.floor(((mpeg1 ? 144 : 72) * bitrate * 1000) / sampleRate) + ((b[p + 2] >> 1) & 1),
    sideInfo: 4 + (b[p + 1] & 1 ? 0 : 2),
    mainData: 4 + (b[p + 1] & 1 ? 0 : 2) + sideInfoSize(mpeg1, mono),
  };
}

function sideInfoSize(mpeg1, mono) {
  if (mpeg1) return mono ? 17 : 32;
  return mono ? 9 : 17;
}

const compatible = (a, b) => a.version === b.version && a.sampleRate === b.sampleRate;

/** Sucht alle Frames der Datei. Es wird nichts dekodiert. */
export async function scanMp3(blob, onProgress = () => {}) {
  if (blob.size > MAX_SIZE) throw new Mp3Error('Die Datei ist größer als 4 GB.');

  let buffer = new Uint8Array(0);
  let base = 0;
  const load = async (pos, length) => {
    if (pos >= base && pos + length <= base + buffer.length) return;
    base = pos;
    buffer = await readBytes(blob, pos, Math.min(blob.size, pos + WINDOW));
    onProgress(pos / blob.size);
  };
  const headerAt = async (pos) => {
    await load(pos, 4);
    return pos + 4 <= blob.size ? parseHeader(buffer, pos - base) : null;
  };

  const offsets = new GrowingArray(Uint32Array);
  const sizes = new GrowingArray(Uint16Array);
  let reference = null;
  let gapless = null;
  let firstFrame = true;
  let inSync = false;
  let vbr = false;
  let pos = 0;
  let skipped = 0;
  let damagedBytes = 0;
  let searchStart = 0;

  while (pos + 4 <= blob.size) {
    if (pos + 4 > base + buffer.length || pos < base) await load(pos, 4);
    const header = parseHeader(buffer, pos - base);
    const end = header ? pos + header.size : 0;

    if (header && end <= blob.size && (!reference || compatible(header, reference))) {
      let accepted = inSync;
      if (!accepted) {
        // Zufällige Bytes können wie ein Header aussehen: Der nächste Frame muss passen.
        const next = await headerAt(end);
        accepted = end === blob.size ? sizes.length > 0 : Boolean(next && compatible(next, header));
        await load(pos, header.size);
      }
      if (accepted) {
        if (firstFrame) {
          firstFrame = false;
          reference = header;
          await load(pos, header.size);
          const tag = readInfoTag(buffer.subarray(pos - base, pos - base + header.size), header);
          if (tag) {
            gapless = tag.gapless;
            pos = end;
            inSync = true;
            continue;
          }
        }
        if (sizes.length) damagedBytes += skipped;
        skipped = 0;
        vbr ||= header.bitrate !== reference.bitrate;
        offsets.push(pos);
        sizes.push(header.size);
        pos = end;
        inSync = true;
        continue;
      }
    }

    inSync = false;
    await load(pos, Math.min(32, blob.size - pos));
    const tagSize = foreignTagSize(buffer.subarray(pos - base, pos - base + 32), blob.size - pos);
    if (tagSize) {
      pos += tagSize;
      searchStart = pos;
      continue;
    }
    pos++;
    skipped++;
    if (!sizes.length && pos - searchStart > GIVE_UP_AFTER) break;
  }

  const count = sizes.length;
  if (!count) throw new Mp3Error('In der Datei wurden keine MP3-Daten gefunden.');

  const { samples, sampleRate, channels, mpeg1 } = reference;
  const raw = count * samples;
  let skipStart = 0;
  let rawEnd = raw;
  if (gapless && gapless.delay + gapless.padding < raw) {
    skipStart = gapless.delay + DECODER_DELAY;
    rawEnd = Math.min(raw, raw - gapless.padding + DECODER_DELAY);
  }
  if (rawEnd <= skipStart) throw new Mp3Error('Die Datei enthält keine hörbaren Daten.');

  const duration = (rawEnd - skipStart) / sampleRate;
  const audioBytes = offsets.at(count - 1) + sizes.at(count - 1) - offsets.at(0) - damagedBytes;
  return {
    blob,
    offsets: offsets.finish(),
    sizes: sizes.finish(),
    count,
    samples,
    sampleRate,
    channels,
    mpeg1,
    vbr,
    skipStart,
    rawEnd,
    duration,
    bitrate: Math.round((audioBytes * 8) / ((raw / sampleRate) * 1000)),
    damagedBytes,
    // z. B. angehängte Aufnahme mit anderer Abtastrate; fehlt in Dauer und Teilen
    droppedTail: skipped > HARMLESS_TAIL ? skipped : 0,
  };
}

/**
 * Schneidet [start, end) in Sekunden heraus und liefert eine abspielbare MP3-Datei.
 * Die Audiodaten werden nur referenziert (Blob.slice), nicht in den Speicher geladen.
 */
export async function cutMp3(info, start, end, { id3 = null, checksum = false } = {}) {
  const { blob, offsets, sizes, samples, sampleRate, count, mpeg1 } = info;
  const s0 = info.skipStart + Math.max(0, Math.round(start * sampleRate));
  const s1 = Math.min(info.rawEnd, info.skipStart + Math.round(end * sampleRate));
  if (!(s1 > s0)) throw new Mp3Error('Das Teil ist leer.');

  // MPEG 2 hat nur ein Granulat je Frame und braucht deshalb einen Frame mehr zum Einschwingen.
  const first = Math.floor(s0 / samples);
  const from = Math.max(0, first - (mpeg1 ? 1 : 2));
  const to = Math.min(count, Math.ceil(s1 / samples));

  const { reservoir, repaired, template } = await prepareStart(info, from, to);
  const prelude = buildFrame(template, reservoir.length, (frame) => {
    frame.set(reservoir, frame.length - reservoir.length);
  });
  const restFrame = from + repaired.length;
  const rest = restFrame < to ? blob.slice(offsets[restFrame], offsets[to - 1] + sizes[to - 1]) : null;
  const audio = new Blob([prelude, ...repaired, ...(rest ? [rest] : [])]);

  let musicCrc = 0;
  if (checksum) {
    await forEachChunk(audio, (chunk) => {
      musicCrc = crc16(chunk, musicCrc);
    });
  }

  const totalFrames = 1 + to - from;
  const delay = samples + s0 - from * samples - DECODER_DELAY;
  const infoFrame = buildFrame(template, INFO_TAG_SIZE, (frame, header) => {
    writeInfoTag(frame, header, {
      frames: totalFrames,
      bytes: frame.length + audio.size,
      vbr: info.vbr,
      delay,
      padding: to * samples - s1 + DECODER_DELAY,
      musicCrc,
      offsetOf: (index) =>
        frame.length + (index ? prelude.length + offsets[from + index - 1] - offsets[from] : 0),
    });
  });

  return new Blob([...(id3 ? [id3] : []), infoFrame, audio], { type: 'audio/mpeg' });
}

/** Sammelt die Reservoir-Bytes vor Frame `from` und entschärft Frames, deren Daten fehlen. */
async function prepareStart(info, from, to) {
  const { blob, offsets, sizes } = info;
  const limit = info.mpeg1 ? 511 : 255; // größter Rückverweis (main_data_begin)
  const readFrame = async (i) => readBytes(blob, offsets[i], offsets[i] + sizes[i]);

  const template = await readFrame(from);
  const pieces = [];
  let available = 0;
  for (let i = from - 1; i >= 0 && available < limit; i--) {
    const frame = await readFrame(i);
    const main = frame.subarray(parseHeader(frame, 0).mainData);
    pieces.unshift(main);
    available += main.length;
  }
  const collected = await readBytes(new Blob(pieces), Math.max(0, available - limit), available);

  // Mitschnitte beginnen oft mitten im Datenstrom: Die ersten Frames verweisen dann auf Daten,
  // die es nicht gibt. Player überspringen sie; mit Vorlauf würden sie als Störgeräusch hörbar.
  const frames = [];
  let missing = 0;
  for (let i = from; i < to && available < limit; i++) {
    const frame = await readFrame(i);
    const header = parseHeader(frame, 0);
    const p = header.sideInfo;
    const backReference = info.mpeg1 ? (frame[p] << 1) | (frame[p + 1] >> 7) : frame[p];
    if (backReference > available) {
      missing = frames.length + 1;
      frames.push(silenceFrame(frame, header));
    } else {
      frames.push(frame);
    }
    available += frame.length - header.mainData;
  }
  return { reservoir: collected, repaired: frames.slice(0, missing), template };
}

function silenceFrame(frame, header) {
  const copy = frame.slice();
  copy[1] |= 1; // ohne CRC, weil sie nicht mehr stimmt
  copy.fill(0, 4, header.mainData);
  return copy;
}

/** Baut einen stummen Frame mit mindestens `payload` Bytes Platz hinter den Seiteninformationen. */
function buildFrame(template, payload, fill) {
  const own = template[2] >> 4;
  for (const index of [own, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
    const head = Uint8Array.of(
      0xff,
      template[1] | 1,
      (index << 4) | (template[2] & 0x0c),
      template[3] & 0xcf,
    );
    const header = parseHeader(head, 0);
    if (header.size < header.mainData + payload) continue;
    const frame = new Uint8Array(header.size);
    frame.set(head);
    fill(frame, header);
    return frame;
  }
  throw new Mp3Error('Dieses MP3-Format wird nicht unterstützt.');
}

function writeInfoTag(frame, header, tag) {
  const view = new DataView(frame.buffer);
  const text = (pos, value) => frame.set(new TextEncoder().encode(value), pos);
  const start = header.mainData;
  text(start, tag.vbr ? 'Xing' : 'Info');
  view.setUint32(start + 4, 0b0111); // Frames, Bytes, Sprungtabelle
  view.setUint32(start + 8, tag.frames);
  view.setUint32(start + 12, tag.bytes);
  for (let i = 0; i < 100; i++) {
    const offset = tag.offsetOf(Math.floor((i * tag.frames) / 100));
    frame[start + 16 + i] = Math.min(255, Math.floor((offset * 256) / tag.bytes));
  }
  const lame = start + 116;
  text(lame, 'LAME3.100'); // Player werten Delay und Padding nur mit dieser Kennung aus
  frame[lame + 21] = tag.delay >> 4;
  frame[lame + 22] = ((tag.delay & 15) << 4) | (tag.padding >> 8);
  frame[lame + 23] = tag.padding & 255;
  view.setUint32(lame + 28, tag.bytes);
  view.setUint16(lame + 32, tag.musicCrc);
  view.setUint16(lame + 34, crc16(frame.subarray(0, lame + 34)));
}

function readInfoTag(frame, header) {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  if (frame.length >= 40 && ascii(frame, 36, 4) === 'VBRI') return { gapless: null };
  const start = [header.mainData, header.mainData - header.sideInfo + 4].find(
    (p) => p + 8 <= frame.length && ['Xing', 'Info'].includes(ascii(frame, p, 4)),
  );
  if (start === undefined) return null;

  const flags = view.getUint32(start + 4);
  const lame =
    start + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (lame + 24 > frame.length || !['LAME', 'Lavf', 'Lavc'].includes(ascii(frame, lame, 4))) {
    return { gapless: null };
  }
  return {
    gapless: {
      delay: (frame[lame + 21] << 4) | (frame[lame + 22] >> 4),
      padding: ((frame[lame + 22] & 15) << 8) | frame[lame + 23],
    },
  };
}

/** Größe eines ID3v2-, APE- oder ID3v1-Blocks am Anfang von `b`, sonst 0. */
function foreignTagSize(b, remaining) {
  if (b.length >= 10 && ascii(b, 0, 3) === 'ID3' && b[3] < 0xff && b[4] < 0xff) {
    const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
    if ((b[6] | b[7] | b[8] | b[9]) < 0x80) return 10 + size + (b[5] & 0x10 ? 10 : 0);
  }
  if (b.length >= 32 && ascii(b, 0, 8) === 'APETAGEX') {
    const size = new DataView(b.buffer, b.byteOffset).getUint32(12, true);
    return 32 + (b[23] & 0x20 ? size : 0); // Bit 29: Kopf- statt Fußblock
  }
  if (remaining === 128 && ascii(b, 0, 3) === 'TAG') return 128;
  return 0;
}

class GrowingArray {
  constructor(Type) {
    this.data = new Type(4096);
    this.length = 0;
  }
  push(value) {
    if (this.length === this.data.length) {
      const bigger = new this.data.constructor(this.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }
  at(index) {
    return this.data[index];
  }
  finish() {
    return this.data.slice(0, this.length);
  }
}
