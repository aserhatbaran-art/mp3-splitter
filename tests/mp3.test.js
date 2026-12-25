import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Mp3Error, cutMp3, scanMp3 } from '../src/core/mp3.js';
import { decode, encode, hasFfmpeg, toBytes } from './helpers.js';

/** Vergleicht den dekodierten Schnitt Sample für Sample mit dem dekodierten Original. */
async function assertExactCut(source, start, end, channels, { tolerance = 1e-5 } = {}) {
  const info = await scanMp3(new Blob([source]));
  const original = decode(source);
  const part = decode(await toBytes(await cutMp3(info, start, end)));
  const a = Math.round(start * info.sampleRate) * channels;
  const b = Math.min(original.length, Math.round(end * info.sampleRate) * channels);
  assert.equal(part.length, b - a, 'Länge in Samples');
  let worst = 0;
  for (let i = 0; i < part.length; i++) worst = Math.max(worst, Math.abs(part[i] - original[a + i]));
  assert.ok(worst <= tolerance, `größte Abweichung ${worst}`);
}

describe('Schnitt gegen ffmpeg', { skip: hasFfmpeg ? false : 'ffmpeg fehlt' }, () => {
  const formats = {
    'CBR 128 stereo': { options: ['-b:a', '128k'] },
    'CBR 320 stereo': { options: ['-b:a', '320k'] },
    'CBR 64 mono, 48 kHz': { options: ['-b:a', '64k'], channels: 1, rate: 48000 },
    'VBR V4 stereo': { options: ['-q:a', '4'] },
    'ohne Info-Tag': { options: ['-b:a', '128k', '-write_xing', '0'] },
    'MPEG 2, 22,05 kHz stereo': { options: ['-b:a', '48k'], rate: 22050 },
    'MPEG 2, 24 kHz mono 16 kbit/s': { options: ['-b:a', '16k'], rate: 24000, channels: 1 },
    'MPEG 2.5, 8 kHz mono': { options: ['-b:a', '16k'], rate: 8000, channels: 1 },
    'MPEG 2.5, 12 kHz stereo': { options: ['-b:a', '32k'], rate: 12000 },
  };
  for (const [name, format] of Object.entries(formats)) {
    test(name, async () => {
      const source = encode(format);
      const channels = format.channels ?? 2;
      for (const [start, end] of [[0, 2], [0.01, 0.5], [1.2345, 3.21], [2.5, 2.6], [4, 6], [0, 99]]) {
        await assertExactCut(source, start, end, channels);
      }
    });
  }

  test('aneinandergehängte Teile ergeben lückenlos das Original', async () => {
    const source = encode({ options: ['-q:a', '5'] });
    const info = await scanMp3(new Blob([source]));
    const edges = [0, 1.111, 2.7, 4.05, info.duration];
    let samples = 0;
    for (let i = 1; i < edges.length; i++) {
      samples += decode(await toBytes(await cutMp3(info, edges[i - 1], edges[i]))).length;
    }
    assert.equal(samples, decode(source).length);
  });

  test('ein Teil lässt sich erneut schneiden', async () => {
    const info = await scanMp3(new Blob([encode({})]));
    const part = await toBytes(await cutMp3(info, 1, 5));
    await assertExactCut(part, 1.3, 2.9, 2);
  });

  test('Mitschnitt, der mitten im Datenstrom beginnt', async () => {
    const source = encode({ options: ['-b:a', '64k', '-write_xing', '0'] });
    const whole = await scanMp3(new Blob([source]));
    const stream = source.subarray(whole.offsets[40] - 77);
    const info = await scanMp3(new Blob([stream]));
    assert.equal(info.count, whole.count - 40);
    await assertExactCut(stream, 1, 2, 2);

    // Der Anfang darf höchstens so laut sein wie das Original, also kein Störgeräusch enthalten.
    const part = decode(await toBytes(await cutMp3(info, 0, 1)));
    assert.ok(part.reduce((max, v) => Math.max(max, Math.abs(v)), 0) < 0.8);
  });

  test('beschädigte Stelle wird übersprungen und gemeldet', async () => {
    const source = encode({ options: ['-b:a', '128k'] });
    const clean = await scanMp3(new Blob([source]));
    const at = clean.offsets[100];
    const junk = Buffer.alloc(3000, 0x55);
    const info = await scanMp3(new Blob([source.subarray(0, at), junk, source.subarray(at)]));
    assert.equal(info.count, clean.count);
    assert.equal(info.damagedBytes, 3000);
  });

  test('Angehängte Aufnahme mit anderer Abtastrate wird gemeldet', async () => {
    const first = encode({ seconds: 3 });
    const second = encode({ seconds: 3, rate: 48000 });
    const info = await scanMp3(new Blob([first, second]));
    assert.ok(Math.abs(info.duration - 3) < 0.001);
    assert.ok(info.droppedTail > second.length * 0.9);
    assert.equal((await scanMp3(new Blob([first.subarray(0, -50)]))).droppedTail, 0);
  });

  test('Kenndaten', async () => {
    const info = await scanMp3(new Blob([encode({ seconds: 6, options: ['-b:a', '128k'] })]));
    assert.ok(Math.abs(info.duration - 6) < 0.001);
    assert.equal(info.bitrate, 128);
    assert.equal(info.vbr, false);
  });
});

test('Dateien ohne MP3-Daten werden abgelehnt', async () => {
  for (const bytes of [new Uint8Array(0), new Uint8Array(50000), Buffer.from('RIFF....WAVE'.repeat(500))]) {
    await assert.rejects(scanMp3(new Blob([bytes])), Mp3Error);
  }
});
