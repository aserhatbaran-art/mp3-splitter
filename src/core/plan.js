import { parseTime } from './time.js';

/*
 * Ein Plan ist eine Liste von Teilen { name, start, end } in Sekunden.
 * Alle Funktionen hier sind rein und kennen weder DOM noch Audiodaten.
 */

export const MAX_PARTS = 999;
export const MIN_LENGTH = 0.05;
const EPSILON = 0.005;
const MAX_LINE = 500;

export class PlanError extends Error {}

export function fromCuts(cuts, duration) {
  const edges = [0, ...cuts, duration];
  return edges.slice(1).map((end, i) => ({ name: '', start: edges[i], end }));
}

export function splitEvery(duration, step) {
  if (!(step >= 1)) throw new PlanError('Die Länge muss mindestens 1 Sekunde sein.');
  if (step >= duration) throw new PlanError('Die Länge muss kürzer als die Datei sein.');
  // Ein Rest unter einer Sekunde wird dem letzten Teil zugeschlagen.
  const count = Math.max(1, Math.ceil((duration - 1) / step));
  assertCount(count);
  return fromCuts(Array.from({ length: count - 1 }, (_, i) => (i + 1) * step), duration);
}

export function splitCount(duration, count) {
  if (!Number.isInteger(count) || count < 2) throw new PlanError('Gib mindestens 2 Teile an.');
  assertCount(count);
  if (duration / count < 1) throw new PlanError('Die Teile wären kürzer als 1 Sekunde.');
  return fromCuts(Array.from({ length: count - 1 }, (_, i) => ((i + 1) * duration) / count), duration);
}

/** Findet Pausen und liefert je Pause die Mitte als Schnittpunkt. NaN in `peaks` heißt unbekannt. */
export function findPauses(peaks, binSeconds, duration, { thresholdDb, minPause, minPart }) {
  const threshold = 10 ** (thresholdDb / 20);
  const minBins = Math.max(1, Math.round(minPause / binSeconds));
  const cuts = [];
  let runStart = -1;
  for (let i = 0; i <= peaks.length; i++) {
    if (i < peaks.length && peaks[i] < threshold) {
      if (runStart < 0) runStart = i;
      continue;
    }
    const touchesEdge = runStart <= 0 || i === peaks.length;
    if (!touchesEdge && i - runStart >= minBins) {
      const cut = ((runStart + i) / 2) * binSeconds;
      if (cut - (cuts.at(-1) ?? 0) >= minPart && duration - cut >= minPart) cuts.push(cut);
    }
    runStart = -1;
  }
  return cuts;
}

const STAMP = String.raw`\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?`;
const RANGE = new RegExp(String.raw`(?<![\d:])(${STAMP})(?:[\])]?\s*(?:-|–|—|bis|to)\s*[\[(]?(${STAMP}))?(?![\d:])`, 'g');

/**
 * Liest eine Titelliste ("0:00 Intro", "1. Intro 0:00 - 3:12") oder den Inhalt einer CUE-Datei.
 * Fehlt ein Ende, gilt der Anfang des nächsten Teils.
 */
export function parseList(text, duration) {
  const { entries, problems } = /^[ \t]*INDEX[ \t]+01[ \t]+\d/im.test(text) ? readCue(text) : readLines(text);
  if (!entries.length && !problems.length) throw new PlanError('Trage mindestens eine Zeile mit Zeitangabe ein.');

  entries.sort((a, b) => a.start - b.start);
  const parts = [];
  entries.forEach((entry, i) => {
    const next = entries.slice(i + 1).find((e) => e.start > entry.start);
    let end = entry.end ?? next?.start ?? duration;
    if (end > duration && end - duration < 1) end = duration;
    if (entry.start >= duration) problems.push(`Zeile ${entry.line}: Der Anfang liegt hinter dem Dateiende.`);
    else if (end > duration) problems.push(`Zeile ${entry.line}: Das Ende liegt hinter dem Dateiende.`);
    else if (end - entry.start < MIN_LENGTH) problems.push(`Zeile ${entry.line}: Das Ende liegt vor dem Anfang.`);
    else parts.push({ name: entry.name, start: entry.start, end });
  });
  if (parts.length) assertCount(parts.length);
  return { parts, problems };
}

function readLines(text) {
  const entries = [];
  const problems = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;
    if (line.length > MAX_LINE) {
      problems.push(`Zeile ${index + 1}: zu lang.`);
      return;
    }
    const matches = [...line.matchAll(RANGE)];
    // Zeiten stehen vorn oder hinten; "Song 3:16" mitten im Titel soll nicht stören.
    const leading = matches.find((m) => /^(?:\d{1,3}\s*[.):–—-]|\s|[[(#•*-])*$/.test(line.slice(0, m.index)));
    const match = leading ?? matches.at(-1);
    const start = match && parseTime(match[1]);
    const end = match?.[2] === undefined ? undefined : parseTime(match[2]);
    if (!match || start === null || end === null) {
      problems.push(`Zeile ${index + 1}: keine gültige Zeitangabe.`);
      return;
    }
    const before = line.slice(0, match.index).replace(/^\s*\d{1,3}\s*[.):–—-]\s*/, '');
    const after = line.slice(match.index + match[0].length);
    entries.push({ line: index + 1, start, end, name: cleanName(`${before} ${after}`) });
  });
  return { entries, problems };
}

function cleanName(text) {
  return text
    .replace(/[[(]\s*[\])]/g, ' ')
    .replace(/^\s*[\])]|[[(]\s*$/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|•*]+|[\s\-–—:|•*]+$/g, '');
}

function readCue(text) {
  if ((text.match(/^[ \t]*FILE\s/gim) ?? []).length > 1) {
    throw new PlanError('Die CUE-Datei beschreibt mehrere Audiodateien. Nur eine wird unterstützt.');
  }
  const entries = [];
  let track = null;
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.length > MAX_LINE) return;
    if (/^\s*TRACK\s+\d+/i.test(line)) track = { line: index + 1, name: '' };
    if (!track) return;
    const title = /^\s*TITLE\s+"?(.*?)"?\s*$/i.exec(line);
    if (title) track.name = title[1];
    const start = /^\s*INDEX\s+01\s+(\d+):(\d{1,2}):(\d{1,2})/i.exec(line);
    if (start) {
      const [, minutes, seconds, frames] = start.map(Number);
      entries.push({ ...track, start: minutes * 60 + seconds + frames / 75, end: undefined });
    }
  });
  return { entries, problems: [] };
}

export function fromChapters(chapters, duration) {
  return chapters
    .filter((c) => c.start < duration)
    .map((c, i, all) => {
      const next = all[i + 1]?.start ?? duration;
      const end = c.end > c.start ? Math.min(c.end, duration) : next;
      return { name: c.name, start: c.start, end };
    })
    .filter((p) => p.end - p.start >= MIN_LENGTH)
    .slice(0, MAX_PARTS);
}

/** Liefert je Teil die Nummern der Teile, mit denen es sich zeitlich überschneidet. */
export function findOverlaps(parts) {
  const result = parts.map(() => []);
  const order = [...parts.keys()].sort((a, b) => parts[a].start - parts[b].start);
  order.forEach((a, position) => {
    for (let k = position + 1; k < order.length; k++) {
      const b = order[k];
      if (parts[b].start >= parts[a].end - EPSILON) break;
      result[a].push(b + 1);
      result[b].push(a + 1);
    }
  });
  return result.map((numbers) => numbers.sort((x, y) => x - y));
}

/**
 * Ermittelt, welche Kanten sich gemeinsam bewegen und wie weit.
 * Mit `linked` wandern Kanten benachbarter Teile mit, die an derselben Stelle liegen.
 */
export function edgeGroup(parts, { id, side }, duration, linked) {
  const time = parts.find((p) => p.id === id)[side];
  const other = side === 'end' ? 'start' : 'end';
  const partners = linked
    ? parts.filter((p) => p.id !== id && Math.abs(p[other] - time) < EPSILON).map((p) => ({ id: p.id, side: other }))
    : [];
  const edges = [{ id, side }, ...partners];
  let min = 0;
  let max = duration;
  for (const edge of edges) {
    const part = parts.find((p) => p.id === edge.id);
    if (edge.side === 'end') min = Math.max(min, part.start + MIN_LENGTH);
    else max = Math.min(max, part.end - MIN_LENGTH);
  }
  return { edges, min, max };
}

export function moveEdges(parts, edges, time) {
  return parts.map((part) => {
    const edge = edges.find((e) => e.id === part.id);
    return edge ? { ...part, [edge.side]: time } : part;
  });
}

/** Teilt das Teil an der Stelle `time`; `preferred` gewinnt bei Überschneidungen. */
export function splitAt(parts, time, preferred) {
  const hits = parts.filter((p) => time - p.start >= MIN_LENGTH && p.end - time >= MIN_LENGTH);
  const target = hits.find((p) => p.id === preferred) ?? hits[0];
  if (!target) throw new PlanError('An dieser Stelle lässt sich nichts teilen.');
  assertCount(parts.length + 1);
  return parts.flatMap((p) =>
    p === target ? [{ ...p, end: time }, { name: '', start: time, end: p.end }] : [p],
  );
}

export function mergeWithNext(parts, index) {
  const [a, b] = parts.slice(index, index + 2);
  const merged = { ...a, name: a.name || b.name, end: Math.max(a.end, b.end) };
  return [...parts.slice(0, index), merged, ...parts.slice(index + 2)];
}

/** Neues Teil in der größten Lücke; ohne Lücke hinter dem letzten Teil bzw. über die ganze Datei. */
export function addPart(parts, duration) {
  assertCount(parts.length + 1);
  let reached = 0;
  let gap = { start: 0, end: 0 };
  for (const part of [...parts, { start: duration, end: duration }]) {
    if (part.start - reached > gap.end - gap.start) gap = { start: reached, end: part.start };
    reached = Math.max(reached, part.end);
  }
  if (gap.end - gap.start < MIN_LENGTH) gap = { start: 0, end: duration };
  return [...parts, { name: '', ...gap }];
}

function assertCount(count) {
  if (count > MAX_PARTS) throw new PlanError(`Das wären ${count} Teile. Möglich sind höchstens ${MAX_PARTS}.`);
}

/** Dateinamen mit fortlaufender Nummer; dadurch sind sie immer eindeutig. */
export function fileNames(parts, baseName) {
  const digits = Math.max(2, String(parts.length).length);
  return parts.map((part, i) => {
    const number = String(i + 1).padStart(digits, '0');
    const name = safeName(part.name);
    return name ? `${number} ${name}.mp3` : `${safeName(baseName) || 'Audio'} - Teil ${number}.mp3`;
  });
}

export function safeName(name) {
  const cleaned = name
    .normalize('NFC')
    // Steuerzeichen, Richtungswechsel und in Windows verbotene Zeichen
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return shorten(cleaned).replace(/^[. ]+|[. ]+$/g, '');
}

/** Kürzt auf 200 Bytes: Die meisten Dateisysteme erlauben höchstens 255 Bytes je Name. */
function shorten(text) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let result = '';
  for (const character of text) {
    bytes += encoder.encode(character).length;
    if (bytes > 200) break;
    result += character;
  }
  return result;
}
