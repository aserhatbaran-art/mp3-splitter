import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { convertToMp3, openAudio, targetRate, toStereo } from '../src/core/convert.js';
import { readId3 } from '../src/core/id3.js';
import { cutMp3, scanMp3 } from '../src/core/mp3.js';
import { Resampler } from '../src/core/resample.js';
import { decode, encode, ffmpeg, hasFfmpeg, toBytes } from './helpers.js';

// In Node fehlt WebCodecs, deshalb laufen hier nur WAV-Dateien durch die ganze Umwandlung.
const TONES = ['0.4*sin(2*PI*(200+150*t)*t)', '0.3*sin(2*PI*(900-60*t)*t)'];
const SECONDS = 3.2;

function makeWav({ seconds = SECONDS, rate = 44100, channels = 2, options = [] } = {}) {
  const source = `aevalsrc=exprs='${TONES.slice(0, channels).join('|')}':s=${rate}:d=${seconds}`;
  return ffmpeg(['-f', 'lavfi', '-i', source, ...options, '-f', 'wav', '-']);
}

async function convert(bytes, options = {}) {
  const audio = await openAudio(new Blob([bytes]));
  try {
    return await convertToMp3(audio, { kbps: 320, ...options });
  } finally {
    audio.input.dispose();
  }
}

/** Abstand zwischen Signal und Fehler in dB. */
function quality(expected, actual) {
  let signal = 0;
  let noise = 0;
  for (let i = 0; i < expected.length; i++) {
    signal += expected[i] ** 2;
    noise += (expected[i] - actual[i]) ** 2;
  }
  return 10 * Math.log10(signal / noise);
}

function sine(frequency, rate, seconds) {
  return Float32Array.from({ length: rate * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * frequency * i) / rate));
}

/** Rechnet in ungleichen Stücken um, wie sie auch ein Decoder liefert. */
function resample(data, from, to) {
  const resampler = new Resampler(from, to, 1);
  const pieces = [];
  for (let pos = 0, step = 1; pos < data.length; pos += step, step = (step * 7) % 4999) {
    pieces.push(resampler.add([data.subarray(pos, pos + step)])[0]);
  }
  pieces.push(resampler.finish()[0]);
  return Float32Array.from(pieces.flatMap((piece) => [...piece]));
}

describe('Umwandlung gegen ffmpeg', { skip: hasFfmpeg ? false : 'ffmpeg fehlt' }, () => {
  const formats = {
    '44,1 kHz stereo, 16 Bit': {},
    '48 kHz mono, 24 Bit': { rate: 48000, channels: 1, options: ['-c:a', 'pcm_s24le'] },
    '32 kHz stereo': { rate: 32000 },
    '96 kHz stereo, Float': { rate: 96000, options: ['-c:a', 'pcm_f32le'] },
    '22,05 kHz mono': { rate: 22050, channels: 1 },
    '8 kHz mono': { rate: 8000, channels: 1 },
  };
  for (const [name, format] of Object.entries(formats)) {
    test(`${name}: gleiche Länge, kein Versatz`, async () => {
      const { rate = 44100, channels = 2 } = format;
      const out = targetRate(rate);
      const mp3 = await toBytes(await convert(makeWav(format)));
      const actual = decode(mp3);
      const reference = makeWav({ rate: out, channels, options: ['-c:a', 'pcm_f32le'] });
      const expected = decode(reference);
      assert.equal(actual.length, SECONDS * out * channels);
      const db = quality(expected, actual);
      assert.ok(db > 35, `nur ${db.toFixed(1)} dB Abstand`);
    });
  }

  test('Bitrate wird eingehalten', async () => {
    for (const kbps of [128, 192, 256, 320]) {
      const info = await scanMp3(await convert(makeWav(), { kbps }));
      assert.equal(info.bitrate, kbps);
      assert.equal(info.vbr, false);
    }
  });

  test('das Ergebnis lässt sich schneiden', async () => {
    const mp3 = await convert(makeWav());
    const info = await scanMp3(mp3);
    assert.ok(Math.abs(info.duration - SECONDS) < 0.001);
    const whole = decode(await toBytes(mp3));
    const part = decode(await toBytes(await cutMp3(info, 1, 2)));
    assert.equal(part.length, 88200);
    assert.ok(quality(whole.subarray(88200, 176400), part) > 90);
  });

  test('Titel und Interpret bleiben erhalten', async () => {
    const wav = makeWav({ options: ['-metadata', 'title=Uebung', '-metadata', 'artist=Ayse'] });
    const id3 = await readId3(await convert(wav));
    assert.equal(id3.title, 'Uebung');
    assert.ok(id3.frames.some((f) => f.id === 'TPE1'));
  });

  test('Fortschritt steigt, Abbruch bricht ab', async () => {
    const steps = [];
    await convert(makeWav(), { onProgress: (part) => steps.push(part) });
    assert.ok(steps.length > 1 && steps.every((s, i) => s <= 1 && (!i || s >= steps[i - 1])));

    const abort = new AbortController();
    const running = convert(makeWav({ seconds: 30 }), { signal: abort.signal, onProgress: () => abort.abort() });
    await assert.rejects(running, { name: 'AbortError' });
  });

  test('MP3 wird erkannt und nicht erneut kodiert', async () => {
    const audio = await openAudio(new Blob([encode({ seconds: 1 })]));
    assert.equal(audio.isMp3, true);
    audio.input.dispose();
  });

  test('5.1 wird zu Stereo, 7.1 abgelehnt', async () => {
    const tones = (count) => `aevalsrc=exprs='${Array(count).fill('0.9*sin(2*PI*440*t)').join('|')}':s=48000:d=1`;
    const wav = (count) => ffmpeg(['-f', 'lavfi', '-i', tones(count), '-f', 'wav', '-']);
    const info = await scanMp3(await convert(wav(6)));
    assert.equal(info.channels, 2);
    await assert.rejects(convert(wav(8)), { key: 'convertChannels' });
  });
});

test('Dateien ohne Ton werden abgelehnt', async () => {
  for (const bytes of [new Uint8Array(0), new Uint8Array(5000), Buffer.from('kein Ton')]) {
    await assert.rejects(openAudio(new Blob([bytes])), { key: 'convertUnsupported' });
  }
});

test('Abtastrate: MPEG-1-Raten bleiben, andere bekommen die nächste passende', () => {
  const expected = { 32000: 32000, 44100: 44100, 48000: 48000, 88200: 44100, 22050: 44100, 96000: 48000, 192000: 48000, 8000: 48000 };
  for (const [from, to] of Object.entries(expected)) assert.equal(targetRate(Number(from)), to);
});

test('Umrechnung erhält hörbaren Ton und entfernt Ultraschall', () => {
  for (const [from, to] of [[96000, 48000], [88200, 44100], [22050, 44100], [37800, 48000]]) {
    const result = resample(sine(1000, from, 1), from, to);
    assert.equal(result.length, to);
    const inner = [2000, to - 2000];
    assert.ok(quality(sine(1000, to, 1).subarray(...inner), result.subarray(...inner)) > 80, `${from} → ${to}`);
  }
  // 30 kHz würde ohne Tiefpass als hörbarer Ton bei 18 kHz erscheinen.
  const alias = resample(sine(30000, 96000, 1), 96000, 48000).subarray(2000, 46000);
  assert.ok(alias.reduce((max, v) => Math.max(max, Math.abs(v)), 0) < 1e-4);
});

test('unmögliche oder zu krumme Abtastraten werden abgelehnt', () => {
  for (const rate of [0, 1000, 383999, 999983, NaN]) {
    assert.throws(() => new Resampler(rate, 48000, 2), { key: 'convertRate' }, String(rate));
  }
  for (const rate of [7350, 37800, 44056, 47952, 384000]) new Resampler(rate, 48000, 2);
});

test('5.1 übersteuert beim Zusammenmischen nicht', () => {
  const full = () => new Float32Array([1, -1]);
  for (const channel of toStereo([full(), full(), full(), full(), full(), full()])) {
    assert.ok(Math.abs(channel[0] - 1) < 1e-6 && Math.abs(channel[1] + 1) < 1e-6);
  }
});
