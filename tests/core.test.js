import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { UserError } from '../src/core/errors.js';
import { buildId3, readId3 } from '../src/core/id3.js';
import * as plan from '../src/core/plan.js';
import { formatTime, parseTime } from '../src/core/time.js';
import { createZip } from '../src/core/zip.js';
import { encode, ffmpeg, hasFfmpeg, toBytes } from './helpers.js';

describe('Zeiten', () => {
  const valid = {
    '1:02:03': 3723, '1:02:03,5': 3723.5, '62:03': 3723, 90: 90, '0:00': 0, ' 12:5 ': 725, '1h 2m 3s': 3723,
    '1 Std 5 Min': 3900, '45 min': 2700, '3,25': 3.25, '100:00:00': 360000,
    '1 sa 5 dk 3 sn': 3903, '2 SAAT': 7200, '10 DAKİKA': 600,
  };
  for (const [text, seconds] of Object.entries(valid)) {
    test(`"${text}"`, () => assert.equal(parseTime(text), seconds));
  }
  for (const text of ['', 'abc', '1:60', '1:60:00', '-5', '1:2:3:4', '1::2', '5 h m']) {
    test(`"${text}" ist ungültig`, () => assert.equal(parseTime(text), null));
  }
  test('Ausgabe', () => {
    assert.equal(formatTime(3723.5), '1:02:03,50');
    assert.equal(formatTime(59.999), '1:00,00');
    assert.equal(formatTime(5, { hours: true, digits: 0 }), '0:00:05');
  });
});

describe('Plan', () => {
  const spans = (parts) => parts.map((p) => [p.start, p.end]);

  test('gleich lange Teile', () => {
    assert.deepEqual(spans(plan.splitEvery(25, 10)), [[0, 10], [10, 20], [20, 25]]);
    assert.deepEqual(spans(plan.splitEvery(20.4, 10)), [[0, 10], [10, 20.4]]);
    assert.deepEqual(spans(plan.splitCount(30, 3)), [[0, 10], [10, 20], [20, 30]]);
    assert.throws(() => plan.splitEvery(10, 0), UserError);
    assert.throws(() => plan.splitEvery(36000, 1), UserError);
    assert.throws(() => plan.splitCount(10, 1.5), UserError);
  });

  test('Pausen: Mitte schneiden, Rand und Unbekanntes ignorieren', () => {
    const peaks = Float32Array.from({ length: 100 }, () => 0.5);
    peaks.fill(0, 0, 10);
    peaks.fill(0.001, 40, 50);
    peaks.fill(0, 60, 63);
    peaks.fill(NaN, 70, 80);
    peaks.fill(0, 95, 100);
    const options = { thresholdDb: -40, minPause: 0.5, minPart: 1 };
    assert.deepEqual(plan.findPauses(peaks, 0.1, 10, options), [4.5]);
    assert.deepEqual(plan.findPauses(peaks, 0.1, 10, { ...options, minPart: 5 }), []);
  });

  test('Zeitliste', () => {
    const { parts, problems } = plan.parseList(
      ['0:00 Intro', '', '2. 1:30 - 2:00 3:16 (Live)', '[02:00] 3. Satz', 'Finale – 4:00', 'ohne Zeit'].join('\n'),
      300,
    );
    assert.deepEqual(parts, [
      { name: 'Intro', start: 0, end: 90 },
      { name: '3:16 (Live)', start: 90, end: 120 },
      { name: '3. Satz', start: 120, end: 240 },
      { name: 'Finale', start: 240, end: 300 },
    ]);
    assert.deepEqual(problems, [{ key: 'lineWithoutTime', params: { line: 6 } }]);
  });

  test('Zeitliste mit Fehlern', () => {
    const problem = (text) => plan.parseList(text, 300).problems.map((p) => p.key);
    assert.deepEqual(problem('10:00 zu spät'), ['lineStartsLate']);
    assert.deepEqual(problem('2:00 - 1:00 verdreht'), ['lineReversed']);
    assert.deepEqual(problem('0:00 - 9:00 zu lang'), ['lineEndsLate']);
    assert.throws(() => plan.parseList(' \n ', 300), UserError);
  });

  test('Zeitliste bleibt auch bei bösartigem Text schnell', () => {
    const started = performance.now();
    plan.parseList(`${'1.  '.repeat(100)}x 0:00\n${'- '.repeat(100_000)}\n${'\n'.repeat(200_000)}0:10 a`, 300);
    assert.ok(performance.now() - started < 1000);
  });

  test('CUE', () => {
    const cue = `TITLE "Album"\nFILE "a.mp3" MP3\n  TRACK 01 AUDIO\n    TITLE "Eins"\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    TITLE "Zwei"\n    INDEX 00 03:10:00\n    INDEX 01 03:12:37`;
    const { parts } = plan.parseList(cue, 400);
    assert.deepEqual(parts.map((p) => p.name), ['Eins', 'Zwei']);
    assert.equal(parts[1].start, 192 + 37 / 75);
  });

  test('Überschneidungen', () => {
    const parts = [{ start: 0, end: 10 }, { start: 9, end: 20 }, { start: 20, end: 30 }, { start: 1, end: 9.5 }];
    assert.deepEqual(plan.findOverlaps(parts), [[2, 4], [1, 4], [], [1, 2]]);
  });

  test('Kanten verschieben, teilen, verbinden, ergänzen', () => {
    const parts = [{ id: 1, name: 'A', start: 0, end: 10 }, { id: 2, name: '', start: 10, end: 20 }];
    const linked = plan.edgeGroup(parts, { id: 2, side: 'start' }, 30, true);
    assert.equal(linked.min, plan.MIN_LENGTH);
    assert.equal(linked.max, 20 - plan.MIN_LENGTH);
    assert.deepEqual(spans(plan.moveEdges(parts, linked.edges, 12)), [[0, 12], [12, 20]]);
    const single = plan.edgeGroup(parts, { id: 2, side: 'start' }, 30, false);
    assert.equal(single.min, 0);
    assert.deepEqual(spans(plan.moveEdges(parts, single.edges, 12)), [[0, 10], [12, 20]]);

    assert.deepEqual(spans(plan.splitAt(parts, 15)), [[0, 10], [10, 15], [15, 20]]);
    assert.throws(() => plan.splitAt(parts, 10), UserError);
    assert.throws(() => plan.splitAt(parts, 25), UserError);
    assert.deepEqual(plan.mergeWithNext(parts, 0), [{ id: 1, name: 'A', start: 0, end: 20 }]);
    assert.deepEqual(plan.addPart(parts, 30).at(-1), { name: '', start: 20, end: 30 });
    assert.deepEqual(plan.addPart(parts, 20).at(-1), { name: '', start: 0, end: 20 });
  });

  test('Dateinamen', () => {
    const names = plan.fileNames([{ name: 'AC/DC: Live?' }, { name: '../..' }, { name: '' }], 'Mix.', 'Teil');
    assert.deepEqual(names, ['01 AC DC Live.mp3', 'Mix - Teil 02.mp3', 'Mix - Teil 03.mp3']);
    assert.equal(plan.safeName('語'.repeat(200)), '語'.repeat(66));
  });
});

test('ID3: Titel und Track neu, Rest übernommen, Kapitel gelesen', { skip: !hasFfmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mp3-'));
  try {
    const meta = join(dir, 'meta.txt');
    writeFileSync(meta, `;FFMETADATA1\ntitle=Ganzes Buch\nartist=Jörg Müller\nalbum=Album\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=2000\ntitle=Anfang\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=2000\nEND=6000\ntitle=Schluß\n`);
    for (const version of ['3', '4']) {
      const source = ffmpeg(
        ['-i', 'pipe:0', '-i', meta, '-map_metadata', '1', '-c', 'copy', '-id3v2_version', version, '-f', 'mp3', '-'],
        encode({}),
      );
      const id3 = await readId3(new Blob([source]));
      assert.equal(id3.title, 'Ganzes Buch');
      assert.deepEqual(id3.chapters, [
        { start: 0, end: 2, name: 'Anfang' },
        { start: 2, end: 6, name: 'Schluß' },
      ]);
      const tag = buildId3(id3, { title: 'Straße 🎵', track: 2, total: 5 });
      const file = join(dir, `v${version}.mp3`);
      writeFileSync(file, Buffer.concat([tag, encode({ options: ['-id3v2_version', '0'] })]));
      const probe = spawnSync('ffprobe', ['-v', 'error', '-show_format', '-show_chapters', '-of', 'json', file]);
      const { format, chapters } = JSON.parse(probe.stdout.toString());
      assert.equal(format.tags.title, 'Straße 🎵');
      assert.equal(format.tags.track, '2/5');
      assert.equal(format.tags.artist, 'Jörg Müller');
      assert.equal(format.tags.album, 'Album');
      assert.equal(chapters.length, 0);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('ID3: beschädigte Tags brechen nicht ab', async () => {
  for (let i = 0; i < 300; i++) {
    const bytes = Uint8Array.from({ length: 200 }, () => Math.random() * 256);
    bytes.set([0x49, 0x44, 0x33, 2 + (i % 3), 0, i & 0xc0, 0, 0, 1, 40, 0x43, 0x48, 0x41, 0x50]);
    assert.ok(Array.isArray((await readId3(new Blob([bytes]))).frames));
  }
});

test('ZIP lässt sich entpacken', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  try {
    const big = Buffer.alloc(3_000_000, 'abc');
    const zip = await createZip([
      { name: '01 Größe.mp3', blob: new Blob(['Hallo']) },
      { name: '02 b.mp3', blob: new Blob([big]) },
    ]);
    const file = join(dir, 'a.zip');
    writeFileSync(file, await toBytes(zip));
    const script = 'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]))';
    const python = spawnSync('python', ['-I', '-c', script, file]);
    assert.equal(python.status, 0, String(python.stderr));
    assert.deepEqual(JSON.parse(python.stdout.toString()), [['01 Größe.mp3', 5], ['02 b.mp3', 3_000_000]]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
