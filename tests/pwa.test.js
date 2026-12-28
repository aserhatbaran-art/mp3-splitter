import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { currentServiceWorker, expectedServiceWorker } from '../scripts/sw-version.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('sw.js ist aktuell (sonst: npm run sw)', () => {
  assert.equal(currentServiceWorker(), expectedServiceWorker());
});

test('Manifest und HTML nennen denselben App-Namen', () => {
  const { name } = JSON.parse(read('manifest.webmanifest'));
  assert.equal(read('index.html').match(/<title>(.+)<\/title>/)[1].replace('&amp;', '&'), name);
});

test('Manifest und HTML verweisen nur auf vorhandene Dateien', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  const links = [...read('index.html').matchAll(/(?:href|src)="(?!https:)([^"#]+)"/g)].map((m) => m[1]);
  for (const path of [...manifest.icons.map((i) => i.src), ...links]) {
    assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), path);
  }
});
