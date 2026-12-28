import { BIN_SECONDS, startAnalysis } from './analysis.js';
import { ConvertView } from './convert-view.js';
import { openAudio } from './core/convert.js';
import { UserError } from './core/errors.js';
import { buildId3, readId3 } from './core/id3.js';
import { cutMp3, scanMp3 } from './core/mp3.js';
import * as plan from './core/plan.js';
import { formatTime, parseTime } from './core/time.js';
import { createZip } from './core/zip.js';
import { Hero } from './hero.js';
import { LANGUAGES, currentLanguage, formatNumber, formatPercent, setLanguage, t, translate } from './i18n.js';
import { PartsList } from './parts-list.js';
import { Player } from './player.js';
import { setUpPwa } from './pwa.js';
import { Waveform } from './waveform.js';

const $ = (id) => document.getElementById(id);
const UNDO_LIMIT = 100;
const APP_NAME = document.title;

const state = {
  base: '',
  info: null,
  id3: null,
  parts: [],
  selected: null,
  playingPart: null,
  undo: [],
  busy: false,
  analysis: null, // { peaks, loudest, progress, done, abort }
  listProblems: [],
  message: { items: [], isError: false },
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
    if (Math.abs(allowed - time) > 0.01) {
      return { key: 'timeRange', params: { min: showTime(min), max: showTime(max) } };
    }
    commit(plan.moveEdges(state.parts, edges, allowed));
    return null;
  },
  merge: (index) => commit(plan.mergeWithNext(state.parts, index)),
  remove: (id) => commit(state.parts.filter((p) => p.id !== id)),
  download: (index) => exportParts([index]),
});
const convertView = new ConvertView($('convert'), {
  isBusy: () => state.busy,
  setBusy: (busy) => {
    state.busy = busy;
  },
  say,
  fail,
  save,
  split: (file) => openFile(file, { discardResult: true }),
});

// --- Ansichten ---

const VIEWS = { start: 'start-status', convert: 'convert-status', editor: 'status' };
const currentView = () => Object.keys(VIEWS).find((id) => !$(id).hidden);

function showView(id, fileName) {
  for (const view of Object.keys(VIEWS)) $(view).hidden = view !== id;
  document.title = `${fileName} – ${APP_NAME}`;
  say();
  // Sonst ginge der Tastaturfokus mit dem ausgeblendeten Knopf verloren.
  $(id).querySelector('h1').focus();
}

// --- Datei öffnen ---

async function openFile(file, { discardResult = false } = {}) {
  if (state.busy) return say({ key: 'busy' });
  if (state.undo.length && !confirm(t('confirmOpen'))) return;
  if (!discardResult && convertView.hasUnsavedResult && !confirm(t('confirmDiscard'))) return;
  state.busy = true;
  const showReading = (part) => say({ key: 'reading', params: { name: file.name, percent: formatPercent(part) } });
  showReading(0);
  try {
    const audio = isMp3Name(file) ? null : await openAudio(file);
    if (audio && !audio.isMp3) {
      openConverter(file, audio);
    } else {
      audio?.input.dispose();
      await openMp3(file, showReading);
    }
  } catch (error) {
    fail(error);
  } finally {
    state.busy = false;
    if (state.info) renderParts();
  }
}

const isMp3Name = ({ name, type }) => /\.mp3$/i.test(name) || type === 'audio/mpeg';

function openConverter(file, audio) {
  closeEditor();
  convertView.open(file, audio);
  showView('convert', file.name);
}

async function openMp3(file, onProgress) {
  const info = await scanMp3(file, onProgress);
  const id3 = await readId3(file);
  closeEditor();
  convertView.close();
  Object.assign(state, {
    info,
    id3,
    base: file.name.replace(/\.[^.]+$/, ''),
    parts: withIds(plan.fromCuts([], info.duration)),
  });
  showEditor(file.name);
  player.open(info);
  beginAnalysis();
}

function closeEditor() {
  state.analysis?.abort.abort();
  player.pause();
  drag = null;
  Object.assign(state, { info: null, id3: null, parts: [], selected: null, playingPart: null, undo: [] });
}

function showEditor(fileName) {
  const { info, id3 } = state;
  const hasChapters = id3.chapters.length > 0;
  $('file-name').textContent = fileName;
  showView('editor', fileName);
  $('wave').setAttribute('aria-valuemax', String(Math.round(info.duration)));

  state.listProblems = [];
  $('tab-chapters').hidden = !hasChapters;
  showTab(hasChapters ? 'tab-chapters' : 'tab-equal');
  renderFile();
  const warnings = [];
  if (info.droppedTail) {
    warnings.push({
      key: 'droppedTail',
      params: { time: showTime(info.duration), size: kilobytes(info.droppedTail) },
    });
  }
  if (info.damagedBytes) {
    warnings.push({ key: 'damaged', params: { size: kilobytes(info.damagedBytes) } });
  }
  say(warnings, warnings.length > 0);
}

function renderFile() {
  const { info, id3, listProblems } = state;
  $('file-meta').textContent = [
    showTime(info.duration),
    `${info.bitrate} kbit/s${info.vbr ? ' (VBR)' : ''}`,
    `${formatNumber(info.sampleRate / 1000)} kHz`,
    info.channels === 1 ? 'mono' : 'stereo',
  ].join(', ');
  $('chapters-info').textContent = t('chaptersFound', { count: id3.chapters.length });
  $('list-problems').replaceChildren(
    ...listProblems.map(({ key, params }) =>
      Object.assign(document.createElement('li'), { textContent: t(key, params) }),
    ),
  );
}

function beginAnalysis() {
  const abort = new AbortController();
  const { peaks, finished } = startAnalysis(state.info, {
    signal: abort.signal,
    onProgress: (part, loudest) => {
      analysis.loudest = loudest;
      analysis.progress = part;
      waveform.peaksChanged(loudest);
      renderAnalysis();
    },
  });
  const analysis = { peaks, loudest: 0, progress: 0, done: false, abort };
  state.analysis = analysis;
  waveform.open(state.info.duration, peaks);
  renderAnalysis();
  renderPauses();
  finished.then(({ failed }) => {
    if (abort.signal.aborted) return;
    analysis.done = true;
    renderPauses();
    if (failed) say({ key: 'waveformIncomplete' }, true);
  });
}

function renderAnalysis() {
  const { progress } = state.analysis;
  $('analysis').textContent = progress < 1 ? t('waveformProgress', { percent: formatPercent(progress) }) : '';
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
  say();
  renderParts();
}

function undo() {
  if (!state.undo.length || drag) return;
  state.parts = state.undo.pop();
  if (!partById(state.selected)) state.selected = null;
  say();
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
const kilobytes = (bytes) => formatNumber(Math.ceil(bytes / 1000));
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
  $('parts-title').textContent = t('parts', { count });
  $('empty').hidden = count > 0;
  $('undo').disabled = !state.undo.length;
  $('export').disabled = !count || state.busy;
  $('export').textContent = t('export', { count });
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
  renderPlayButton();
  renderParts();
}

function renderPlayButton() {
  $('play').querySelector('use').setAttribute('href', player.playing ? '#i-pause' : '#i-play');
  $('play').setAttribute('aria-label', t(player.playing ? 'pause' : 'play'));
}

/** Zeigt eine oder mehrere Meldungen { key, params }; ohne Angabe wird die Zeile geleert. */
function say(message = [], isError = false) {
  state.message = { items: [message].flat(), isError };
  renderMessage();
}

function renderMessage() {
  const { items, isError } = state.message;
  const target = $(VIEWS[currentView()]);
  target.classList.toggle('error', isError);
  target.textContent = items.map(({ key, params }) => t(key, params)).join(' ');
}

function fail(error) {
  if (error instanceof UserError) return say(error, true);
  console.error(error);
  const unreadable = ['NotReadableError', 'NotFoundError'].includes(error.name);
  say(unreadable ? { key: 'unreadable' } : { key: 'failed', params: { message: error.message } }, true);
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

function timeFrom(id) {
  const seconds = parseTime($(id).value);
  $(id).setAttribute('aria-invalid', String(seconds === null));
  if (seconds === null) throw new UserError('timeFormat');
  return seconds;
}

onSubmit('form-length', () => commit(plan.splitEvery(duration(), timeFrom('length')), null));
onSubmit('form-count', () => commit(plan.splitCount(duration(), $('count').valueAsNumber), null));
onSubmit('panel-chapters', () => commit(plan.fromChapters(state.id3.chapters, duration()), null));
onSubmit('panel-pauses', () => commit(plan.fromCuts(findPauses(), duration()), null));
onSubmit('panel-list', () => {
  const { parts, problems } = plan.parseList($('list').value, duration());
  state.listProblems = problems;
  renderFile();
  if (parts.length) commit(parts, null);
});

function findPauses() {
  const { peaks, loudest } = state.analysis;
  return plan.findPauses(peaks, BIN_SECONDS, duration(), {
    // Bezug ist die lauteste Stelle, damit auch leise Aufnahmen funktionieren.
    thresholdDb: $('threshold').valueAsNumber + 20 * Math.log10(loudest || 1),
    minPause: timeFrom('min-pause'),
    minPart: timeFrom('min-part'),
  });
}

function renderPauses() {
  $('threshold-value').textContent = `${$('threshold').value.replace('-', '−')} dB`;
  let count = 0;
  let message = t('pausesWaiting');
  if (state.analysis?.done) {
    try {
      count = findPauses().length;
      message = t('pausesFound', { count });
      if (count >= plan.MAX_PARTS) {
        count = 0;
        message = t('pausesTooMany');
      }
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      message = t(error.key, error.params);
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
  if (file.size > 1 << 20) throw new UserError('listFileTooBig');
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
    say({ key: 'fixTime' }, true);
    invalid.focus();
    return;
  }
  state.busy = true;
  renderParts();
  showProgress(0);
  try {
    const { info, id3, parts, base } = state;
    const names = plan.fileNames(parts, base, t('part'));
    const files = [];
    for (const [step, index] of indexes.entries()) {
      const part = parts[index];
      const tag = buildId3(id3, {
        title: part.name || t('partTitle', { title: id3.title || base, number: index + 1 }),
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
      save(zip, t('zipName', { name: plan.safeName(base) || 'Audio' }));
    }
    say({ key: 'downloadStarted', params: { count: files.length } });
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

// --- Sprache ---

function renderLanguage() {
  const other = LANGUAGES.find((l) => l !== currentLanguage());
  document.documentElement.lang = currentLanguage();
  $('language').lang = other;
  translate(document);
  translate($('part-template').content);
  hero.refresh();
  renderPlayButton();
  renderMessage();
  convertView.render();
  if (!state.info) return;
  renderFile();
  renderAnalysis();
  renderPauses();
  renderParts();
}

$('language').addEventListener('click', () => {
  setLanguage($('language').lang);
  renderLanguage();
});

// --- Knöpfe, Tastatur, Ziehen und Ablegen ---

const pickFile = () => $('file').click();
$('choose').addEventListener('click', pickFile);
$('reopen').addEventListener('click', pickFile);
$('convert-reopen').addEventListener('click', pickFile);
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

renderLanguage();
setUpPwa({
  installButton: $('install'),
  updateButton: $('update'),
  hasWork: () => state.busy || state.undo.length > 0 || convertView.hasUnsavedResult,
});
