import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

export function ffmpeg(args, input) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    input,
    maxBuffer: 1 << 30,
  });
  if (result.status !== 0) throw new Error(`ffmpeg: ${result.stderr}`);
  return result.stdout;
}

/** Ton mit ständig wechselnder Frequenz und Rauschen: Jeder Versatz fällt im Vergleich auf. */
export function encode({ seconds = 6, rate = 44100, channels = 2, options = [] }) {
  const source = `aevalsrc=exprs='0.4*sin(2*PI*(200+150*t)*t)+0.1*(random(0)-0.5)|0.3*sin(2*PI*(900-60*t)*t)':s=${rate}:d=${seconds}`;
  // Über eine Pipe könnte ffmpeg den Info-Tag am Dateianfang nicht nachträglich ausfüllen.
  return withFile((file) => {
    ffmpeg(['-f', 'lavfi', '-i', source, '-ac', String(channels), '-c:a', 'libmp3lame', ...options, '-f', 'mp3', '-y', file]);
    return readFileSync(file);
  });
}

function withFile(use) {
  const dir = mkdtempSync(join(tmpdir(), 'mp3-'));
  try {
    return use(join(dir, 'a.mp3'));
  } finally {
    rmSync(dir, { recursive: true });
  }
}

export function decode(bytes) {
  const out = withFile((file) => {
    writeFileSync(file, bytes);
    return ffmpeg(['-i', file, '-f', 'f32le', '-']);
  });
  return new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.length));
}

export const toBytes = async (blob) => Buffer.from(await blob.arrayBuffer());
