import { BIN_SECONDS, startAnalysis } from './analysis.js';
import { buildId3, readId3 } from './core/id3.js';
import { Mp3Error, cutMp3, scanMp3 } from './core/mp3.js';
import * as plan from './core/plan.js';
import { formatTime, parseTime } from './core/time.js';
import { ZipError, createZip } from './core/zip.js';
import { Hero } from './hero.js';
import { PartsList } from './parts-list.js';
import { Player } from './player.js';
import { setUpPwa } from './pwa.js';
import { Waveform } from './waveform.js';

const $ = (id) => document.getElementById(id);
const UNDO_LIMIT = 100;
const numberFormat = new Intl.NumberFormat('de-DE');

const state = {
  base: '',
  info: null,
  id3: null,
  parts: [],
  selected: null,
  playingPart: null,
  undo: [],
  busy: false,
  analysis: null, // { peaks, loudest, done, abort }
};
let nextId = 1;
let drag = null;

const hero = new Hero($('hero'));
const player = new Player($('audio'), renderPlayer);
const waveform = new Waveform(
  { canvas: $('wave-canvas'), overview: $('overview'), playhead: $('playhead') },
  {
    seek: (time) => {
      state.playingPart = null;
      run(() => player.seek(time));
    },
    select: (id) => select(id),
    dragStart: ({ id, side }) => {
      select(id);
      drag = { before: state.parts, ...plan.edgeGroup(state.parts, { id, side }, duration(), $('linked').checked) };
    },
    drag: (time) => {
      if (!drag) return;
      state.parts = plan.moveEdges(state.parts, drag.edges, clamp(time, drag.min, drag.max));
      renderParts();
    },
    dragEnd: () => {
      if (!drag) return;
      const { before } = drag;
      const after = state.parts;
      drag = null;
      state.parts = before;
      commit(after);
    },
    // Der Browser hat die Geste übernommen, z. B. zum Scrollen auf dem Touchscreen.
    dragCancel: () => {
      if (!drag) return;
      state.parts = drag.before;
      drag = null;
      renderParts();
    },
    view: ({ zoomed }) => {
      $('overview').hidden = !zoomed;
      $('zoom-out').disabled = !zoomed;
      $('zoom-all').disabled = !zoomed;
    },
  },
);
const partsList = new PartsList($('parts'), $('part-template'), {
  select: (id) => {
    if (id === state.selected) return;
    select(id);
    waveform.reveal(partById(id));
  },
  play: (id) => {
    if (player.playing && state.playingPart === id) return player.pause();
    const { start, end } = partById(id);
    state.playingPart = id;
    run(() => player.play(start, end));
  },
  rename: (id, name) => commit(state.parts.map((p) => (p.id === id ? { ...p, name } : p))),
  move: (id, side, time) => {
    const { edges, min, max } = plan.edgeGroup(state.parts, { id, side }, duration(), $('linked').checked);
    // Angezeigte Zeiten sind gerundet; wer die Grenze abtippt, meint die Grenze.
    const allowed = clamp(time, min, max);
    if (Math.abs(allowed - time) > 0.01) return `Möglich ist ${showTime(min)} bis ${showTime(max)}.`;
    commit(plan.moveEdges(state.parts, edges, allowed));
    return null;
  },
  merge: (index) => commit(plan.mergeWithNext(state.parts, index)),
  remove: (id) => commit(state.parts.filter((p) => p.id !== id)),
  download: (index) => exportParts([index]),
});

// --- Datei öffnen ---

async function openFile(file) {
  if (state.busy) return say('Einen Moment, die vorherige Aktion läuft noch.');
  if (state.undo.length && !confirm('Andere Datei öffnen? Die jetzige Einteilung geht verloren.')) return;
  state.busy = true;
  say(`${file.name} wird gelesen …`);
  try {
    const info = await scanMp3(file, (part) => say(`${file.name} wird gelesen … ${percent(part)}`));
    const id3 = await readId3(file);
    state.analysis?.abort.abort();
    drag = null;
    Object.assign(state, {
      info,
      id3,
      base: file.name.replace(/\.mp3$/i, ''),
      parts: withIds(plan.fromCuts([], info.duration)),
      selected: null,
      playingPart: null,
      undo: [],
    });
    showEditor(file.name);
    player.open(info);
    beginAnalysis();
  } catch (error) {
    fail(error);
  } finally {
    state.busy = false;
    if (state.info) renderParts();
  }
}

function showEditor(fileName) {
  const { info, id3 } = state;
  $('start').hidden = true;
  $('editor').hidden = false;
  document.title = `${fileName} – MP3-Splitter`;
  $('file-name').textContent = fileName;
  $('file-meta').textContent = [
    showTime(info.duration),
    `${info.bitrate} kbit/s${info.vbr ? ' (VBR)' : ''}`,
    `${numberFormat.format(info.sampleRate / 1000)} kHz`,
    info.channels === 1 ? 'mono' : 'stereo',
  ].join(', ');
  $('wave').setAttribute('aria-valuemax', String(Math.round(info.duration)));

  $('list-problems').replaceChildren();
  $('tab-chapters').hidden = !id3.chapters.length;
  $('chapters-info').textContent = `Die Datei enthält ${id3.chapters.length} Kapitelmarken.`;
  showTab(id3.chapters.length ? 'tab-chapters' : 'tab-equal');
  const warnings = [];
  if (info.droppedTail) {
    warnings.push(
      `Nur die ersten ${showTime(info.duration)} sind lesbar. Der Rest (${kilobytes(info.droppedTail)}) ist beschädigt oder hat eine andere Abtastrate und fehlt in den Teilen.`,
    );
  }
  if (info.damagedBytes) {
    warnings.push(`Die Datei hat beschädigte Stellen (${kilobytes(info.damagedBytes)}). Hör die Schnitte dort nach.`);
  }
  say(warnings.join(' '), warnings.length > 0);
}

function beginAnalysis() {
  const abort = new AbortController();
  const { peaks, finished } = startAnalysis(state.info, {
    signal: abort.signal,
    onProgress: (part, loudest) => {
      analysis.loudest = loudest;
      waveform.peaksChanged(loudest);
      $('analysis').textContent = part < 1 ? `Wellenform ${percent(part)}` : '';
    },
  });
  const analysis = { peaks, loudest: 0, done: false, abort };
  state.analysis = analysis;
  waveform.open(state.info.duration, peaks);
  $('analysis').textContent = 'Wellenform 0 %';
  renderPauses();
  finished.then(({ failed }) => {
    if (abort.signal.aborted) return;
    analysis.done = true;
    renderPauses();
    if (failed) say('Ein Teil der Wellenform fehlt, weil der Browser ihn nicht lesen konnte. Schneiden geht trotzdem.', true);
  });
}

// --- Zustand der Teile ---

const duration = () => state.info.duration;
const partById = (id) => state.parts.find((p) => p.id === id);
const withIds = (parts) => parts.map((p) => (p.id ? p : { ...p, id: nextId++ }));

/** Übernimmt eine neue Einteilung und merkt sich die alte für „Rückgängig“. */
function commit(parts, selected = state.selected) {
  state.undo.push(state.parts);
  if (state.undo.length > UNDO_LIMIT) state.undo.shift();
  state.parts = withIds(parts).sort((a, b) => a.start - b.start || a.end - b.end);
  state.selected = partById(selected) ? selected : null;
  say('');
  renderParts();
}

function undo() {
  if (!state.undo.length || drag) return;
  state.parts = state.undo.pop();
  if (!partById(state.selected)) state.selected = null;
  say('');
  renderParts();
}

function select(id) {
  state.selected = id;
  renderParts();
}

function cutHere() {
  run(() => {
    const time = player.position;
    commit(plan.splitAt(state.parts, time, state.selected));
    select(state.parts.find((p) => p.start === time)?.id ?? null);
  });
}

// --- Anzeige ---

const showTime = (seconds) => formatTime(seconds, { hours: duration() >= 3600 });
const kilobytes = (bytes) => `${numberFormat.format(Math.ceil(bytes / 1000))} kB`;
const percent = (part) => `${Math.floor(part * 100)} %`;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function renderParts() {
  const { parts, selected } = state;
  const count = parts.length;
  partsList.update(parts, {
    selected,
    playing: player.playing ? state.playingPart : null,
    hours: duration() >= 3600,
  });
  waveform.update(parts, selected);
  $('parts-title').textContent = count === 1 ? '1 Teil' : `${count} Teile`;
  $('empty').hidden = count > 0;
  $('undo').disabled = !state.undo.length;
  $('export').disabled = !count || state.busy;
  $('export').textContent = count === 1 ? 'Teil als MP3 herunterladen' : `${count} Teile als ZIP herunterladen`;
}

let wasPlaying = false;
function renderPlayer() {
  if (!state.info) return;
  const { position, playing } = player;
  $('time').textContent = showTime(position);
  $('wave').setAttribute('aria-valuenow', String(Math.round(position)));
  $('wave').setAttribute('aria-valuetext', showTime(position));
  waveform.setPosition(position, playing);
  if (playing === wasPlaying) return;
  wasPlaying = playing;
  $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
  $('play').setAttribute('aria-label', playing ? 'Anhalten' : 'Abspielen');
  renderParts();
}

function say(message, isError = false) {
  const target = $('editor').hidden ? $('start-status') : $('status');
  target.classList.toggle('error', isError);
  target.textContent = message;
}

function fail(error) {
  const known = [Mp3Error, plan.PlanError, ZipError].some((type) => error instanceof type);
  if (known) return say(error.message, true);
  console.error(error);
  const unreadable = ['NotReadableError', 'NotFoundError'].includes(error.name);
  say(
    unreadable
      ? 'Die Datei ist nicht mehr lesbar. Wurde sie verschoben oder geändert? Öffne sie erneut.'
      : `Das hat nicht geklappt: ${error.message}`,
    true,
  );
}

/** Führt eine Aktion aus und zeigt Fehler in der Statuszeile. */
async function run(action) {
  try {
    await action();
  } catch (error) {
    fail(error);
  }
}

// --- Automatisch teilen ---

const tabs = [...document.querySelectorAll('[role="tab"]')];

function showTab(id) {
  for (const tab of tabs) {
    const active = tab.id === id;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    $(tab.getAttribute('aria-controls')).hidden = !active;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => showTab(tab.id));
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const visible = tabs.filter((t) => !t.hidden);
    const target = visible.at((visible.indexOf(tab) + step) % visible.length);
    showTab(target.id);
    target.focus();
  });
}

function onSubmit(id, action) {
  $(id).addEventListener('submit', (e) => {
    e.preventDefault();
    run(action);
  });
}

function timeFrom(id, label) {
  const seconds = parseTime($(id).value);
  if (seconds === null) throw new plan.PlanError(`${label}: Schreibe die Zeit so: 10:00 oder 1:30:00.`);
  return seconds;
}

onSubmit('form-length', () => commit(plan.splitEvery(duration(), timeFrom('length', 'Länge je Teil')), null));
onSubmit('form-count', () => commit(plan.splitCount(duration(), $('count').valueAsNumber), null));
onSubmit('panel-chapters', () => commit(plan.fromChapters(state.id3.chapters, duration()), null));
onSubmit('panel-pauses', () => commit(plan.fromCuts(findPauses(), duration()), null));
onSubmit('panel-list', () => {
  const { parts, problems } = plan.parseList($('list').value, duration());
  $('list-problems').replaceChildren(
    ...problems.map((text) => Object.assign(document.createElement('li'), { textContent: text })),
  );
  if (parts.length) commit(parts, null);
});

function findPauses() {
  const { peaks, loudest } = state.analysis;
  return plan.findPauses(peaks, BIN_SECONDS, duration(), {
    // Bezug ist die lauteste Stelle, damit auch leise Aufnahmen funktionieren.
    thresholdDb: $('threshold').valueAsNumber + 20 * Math.log10(loudest || 1),
    minPause: timeFrom('min-pause', 'Pause mindestens'),
    minPart: timeFrom('min-part', 'Teil mindestens'),
  });
}

function renderPauses() {
  $('threshold-value').textContent = `${$('threshold').value.replace('-', '−')} dB`;
  let count = 0;
  let message = 'Verfügbar, sobald die Wellenform fertig ist.';
  if (state.analysis?.done) {
    try {
      count = findPauses().length;
      message = count === 1 ? '1 Pause gefunden.' : `${count} Pausen gefunden.`;
      if (count >= plan.MAX_PARTS) {
        count = 0;
        message = 'Zu viele Pausen. Erhöhe die Mindestlängen.';
      }
    } catch (error) {
      if (!(error instanceof plan.PlanError)) throw error;
      message = error.message;
    }
  }
  $('pauses-result').textContent = message;
  $('apply-pauses').disabled = !count;
}
$('panel-pauses').addEventListener('input', renderPauses);

$('open-list').addEventListener('click', () => $('list-file').click());
$('list-file').addEventListener('change', (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) run(() => loadList(file));
});

async function loadList(file) {
  if (file.size > 1 << 20) throw new plan.PlanError('Die Textdatei ist zu groß.');
  const bytes = await file.arrayBuffer();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes); // ältere CUE-Dateien
  }
  $('list').value = text;
  showTab('tab-list');
}

// --- Herunterladen ---

async function exportParts(indexes) {
  if (state.busy) return;
  const invalid = partsList.invalidInput;
  if (invalid) {
    say('Korrigiere zuerst die markierte Zeit.', true);
    invalid.focus();
    return;
  }
  state.busy = true;
  renderParts();
  showProgress(0);
  try {
    const { info, id3, parts, base } = state;
    const names = plan.fileNames(parts, base);
    const files = [];
    for (const [step, index] of indexes.entries()) {
      const part = parts[index];
      const tag = buildId3(id3, {
        title: part.name || `${id3.title || base} (Teil ${index + 1})`,
        track: index + 1,
        total: parts.length,
      });
      files.push({
        name: names[index],
        blob: await cutMp3(info, part.start, part.end, { id3: tag, checksum: true }),
      });
      showProgress((step + 1) / indexes.length / 2);
    }
    if (files.length === 1) {
      save(files[0].blob, files[0].name);
    } else {
      const zip = await createZip(files, (part) => showProgress(0.5 + part / 2));
      save(zip, `${plan.safeName(base) || 'Audio'} (geteilt).zip`);
    }
    say(files.length === 1 ? 'Download gestartet.' : `Download mit ${files.length} Teilen gestartet.`);
  } catch (error) {
    fail(error);
  } finally {
    state.busy = false;
    $('progress').hidden = true;
    renderParts();
  }
}

function showProgress(part) {
  $('progress').hidden = false;
  $('progress').value = part;
}

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}

// --- Knöpfe, Tastatur, Ziehen und Ablegen ---

const pickFile = () => $('file').click();
$('choose').addEventListener('click', pickFile);
$('reopen').addEventListener('click', pickFile);
$('file').addEventListener('change', (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (file) openFile(file);
});

function togglePlay() {
  state.playingPart = null;
  run(() => player.toggle());
}

$('play').addEventListener('click', togglePlay);
$('cut').addEventListener('click', cutHere);
$('zoom-in').addEventListener('click', () => waveform.zoom(0.5));
$('zoom-out').addEventListener('click', () => waveform.zoom(2));
$('zoom-all').addEventListener('click', () => waveform.showAll());
$('undo').addEventListener('click', undo);
$('add').addEventListener('click', () => run(() => commit(plan.addPart(state.parts, duration()))));
$('export').addEventListener('click', () => exportParts([...state.parts.keys()]));

$('wave').addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 0.1 : 1;
  const target = {
    ArrowLeft: player.position - step,
    ArrowRight: player.position + step,
    PageDown: player.position - 30,
    PageUp: player.position + 30,
    Home: 0,
    End: duration(),
  }[e.key];
  if (target === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  const time = clamp(target, 0, duration());
  state.playingPart = null;
  renderParts();
  run(() => player.seek(time));
  waveform.reveal({ start: time, end: time + 0.001 });
});

document.addEventListener('keydown', (e) => {
  if ($('editor').hidden || e.target.closest('input, textarea')) return;
  if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  } else if (e.key === ' ' && !e.target.closest('button')) {
    e.preventDefault();
    togglePlay();
  } else if (e.key.toLowerCase() === 't') {
    cutHere();
  }
});

let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => {
  if (hasFiles(e)) hero.dragging = ++dragDepth > 0;
});
addEventListener('dragleave', (e) => {
  if (hasFiles(e)) hero.dragging = --dragDepth > 0;
});
addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  hero.dragging = false;
  const [file] = e.dataTransfer.files;
  if (!file) return;
  if (state.info && /\.(cue|txt)$/i.test(file.name)) run(() => loadList(file));
  else openFile(file);
});

setUpPwa({
  installButton: $('install'),
  updateButton: $('update'),
  hasWork: () => state.busy || state.undo.length > 0,
});
