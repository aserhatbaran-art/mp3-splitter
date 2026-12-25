import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { setLanguage, t } from '../src/i18n.js';
import { texts } from '../src/texts.js';

const src = new URL('../src/', import.meta.url);
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const code = readdirSync(src, { recursive: true })
  .filter((name) => name.endsWith('.js') && name !== 'texts.js')
  .map((name) => readFileSync(new URL(name.replaceAll('\\', '/'), src), 'utf8'))
  .join('\n');

const variants = (entry) => (typeof entry === 'string' ? [entry] : [entry.one, entry.other]);
const placeholders = (entry) => [...variants(entry).at(-1).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('beide Sprachen haben dieselben Schlüssel und Platzhalter', () => {
  assert.deepEqual(Object.keys(texts.tr), Object.keys(texts.de));
  for (const key of Object.keys(texts.de)) {
    assert.deepEqual(placeholders(texts.tr[key]), placeholders(texts.de[key]), key);
    for (const text of variants(texts.tr[key])) assert.ok(text?.trim(), key);
  }
});

test('jeder verwendete Schlüssel existiert, jeder vorhandene wird verwendet', () => {
  const inHtml = [
    ...[...html.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/data-i18n-attr="([^"]+)"/g)].flatMap((m) => m[1].split(' ').map((pair) => pair.split(':')[1])),
  ];
  const inCode = [...code.matchAll(/(?:\bt\(|key: |UserError\()'(\w+)'/g)].map((m) => m[1]);
  for (const key of [...inHtml, ...inCode]) assert.ok(key in texts.de, key);
  const unused = Object.keys(texts.de).filter((key) => !inHtml.includes(key) && !code.includes(`'${key}'`));
  assert.deepEqual(unused, []);
});

test('der deutsche Text im HTML entspricht den Übersetzungen', () => {
  for (const [, key, text] of html.matchAll(/data-i18n="(\w+)"[^>]*>([^<]+)</g)) {
    assert.equal(text, texts.de[key], key);
  }
});

test('Ersetzung, Einzahl und Sprachwechsel', () => {
  assert.equal(t('parts', { count: 1 }), '1 Teil');
  assert.equal(t('parts', { count: 3 }), '3 Teile');
  setLanguage('tr');
  assert.equal(t('parts', { count: 1 }), '1 parça');
  assert.equal(t('failed', { message: '$& {x}' }), 'İşlem başarısız oldu: $& {x}');
  setLanguage('de');
});
