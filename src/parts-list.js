import { findOverlaps } from './core/plan.js';
import { formatTime, parseTime } from './core/time.js';
import { currentLanguage, t, translate } from './i18n.js';

/**
 * Bearbeitbare Tabelle der Teile. Jede Zeile gehört fest zu einem Teil: So bleibt der Fokus erhalten,
 * und ein Klick trifft auch dann kein falsches Teil, wenn sich gerade die Reihenfolge ändert.
 */
export class PartsList {
  #list;
  #template;
  #on;
  #rows = new Map(); // Teil-ID → Zeile
  #hours = false;

  /** @param on Rückrufe: select(id), play(id), rename(id, name), move(id, side, sekunden) → { key, params } | null,
   *  merge(index), remove(id), download(index) */
  constructor(list, template, on) {
    this.#list = list;
    this.#template = template;
    this.#on = on;
  }

  /** Erste Zeile mit einer Zeit, die nicht übernommen wurde. */
  get invalidInput() {
    return this.#list.querySelector('[aria-invalid="true"]');
  }

  update(parts, { selected, playing, hours }) {
    this.#hours = hours;
    const ids = new Set(parts.map((p) => p.id));
    for (const [id, row] of this.#rows) {
      if (ids.has(id)) continue;
      row.root.remove();
      this.#rows.delete(id);
    }
    const focused = document.activeElement;
    const overlaps = findOverlaps(parts);
    parts.forEach((part, index) => {
      if (!this.#rows.has(part.id)) this.#rows.set(part.id, this.#createRow());
      const row = this.#rows.get(part.id);
      const place = this.#list.children[index];
      if (place !== row.root) this.#list.insertBefore(row.root, place ?? null);
      this.#fillRow(row, part, index, {
        selected: part.id === selected,
        playing: part.id === playing,
        last: index === parts.length - 1,
        overlapping: overlaps[index],
      });
    });
    // Beim Umsortieren verliert eine verschobene Zeile den Fokus.
    if (focused !== document.activeElement && this.#list.contains(focused)) focused.focus();
  }

  #createRow() {
    const root = this.#template.content.firstElementChild.cloneNode(true);
    const find = (selector) => root.querySelector(selector);
    const row = {
      root,
      part: null,
      index: 0,
      play: find('.play'),
      playIcon: find('.play use'),
      number: find('.number'),
      name: find('.name'),
      start: find('.start'),
      end: find('.end'),
      length: find('.length'),
      merge: find('.merge'),
      remove: find('.delete'),
      download: find('.download'),
      note: find('.note'),
      errors: { start: null, end: null }, // { key, params }
      overlapping: [],
    };

    root.addEventListener('focusin', () => this.#on.select(row.part.id));
    row.play.addEventListener('click', () => this.#on.play(row.part.id));
    row.merge.addEventListener('click', () => this.#on.merge(row.index));
    row.remove.addEventListener('click', () => this.#on.remove(row.part.id));
    row.download.addEventListener('click', () => this.#on.download(row.index));
    row.name.addEventListener('change', () => this.#on.rename(row.part.id, row.name.value.trim()));
    for (const side of ['start', 'end']) {
      const input = row[side];
      input.addEventListener('change', () => this.#commitTime(row, side));
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        this.#setError(row, side, null);
        input.value = this.#format(row.part[side]);
      });
    }
    return row;
  }

  #commitTime(row, side) {
    const input = row[side];
    if (input.value === this.#format(row.part[side])) {
      this.#setError(row, side, null);
      return;
    }
    const seconds = parseTime(input.value);
    if (seconds === null) {
      this.#setError(row, side, { key: 'timeFormat' });
      return;
    }
    this.#setError(row, side, null);
    const error = this.#on.move(row.part.id, side, seconds);
    if (error) this.#setError(row, side, error);
  }

  #setError(row, side, error) {
    row.errors[side] = error;
    row[side].setAttribute('aria-invalid', String(Boolean(error)));
    this.#showNote(row);
  }

  #showNote(row) {
    const error = row.errors.start ?? row.errors.end;
    const overlap = row.overlapping.length ? { key: 'overlaps', params: { numbers: row.overlapping.join(', ') } } : null;
    const note = error ?? overlap;
    row.note.textContent = note ? t(note.key, note.params) : '';
    row.note.classList.toggle('error', Boolean(error));
    row.note.hidden = !row.note.textContent;
  }

  #fillRow(row, part, index, { selected, playing, last, overlapping }) {
    const isNew = !row.part;
    const number = index + 1;
    if (row.language !== currentLanguage()) translate(row.root);
    if (row.language !== currentLanguage() || row.index !== index) {
      row.number.textContent = number;
      row.name.placeholder = t('partNumber', { number });
      const labels = {
        name: 'titleOf', start: 'startOf', end: 'endOf', merge: 'mergePart', remove: 'deletePart', download: 'downloadPart',
      };
      for (const [field, key] of Object.entries(labels)) row[field].setAttribute('aria-label', t(key, { number }));
    }
    if (isNew || row.part.name !== part.name) row.name.value = part.name;
    for (const side of ['start', 'end']) {
      if (!isNew && row.part[side] === part[side] && row.hours === this.#hours) continue;
      row[side].value = this.#format(part[side]);
      row.errors[side] = null;
      row[side].setAttribute('aria-invalid', 'false');
    }
    row.part = part;
    row.index = index;
    row.hours = this.#hours;
    row.language = currentLanguage();
    row.overlapping = overlapping;

    row.length.textContent = this.#format(part.end - part.start);
    row.merge.disabled = last;
    row.root.classList.toggle('selected', selected);
    row.playIcon.setAttribute('href', playing ? '#i-pause' : '#i-play');
    row.play.setAttribute('aria-label', playing ? t('pause') : t('playPart', { number }));
    this.#showNote(row);
  }

  #format(seconds) {
    return formatTime(seconds, { hours: this.#hours });
  }
}
