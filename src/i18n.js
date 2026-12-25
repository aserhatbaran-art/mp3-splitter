import { texts } from './texts.js';

export const LANGUAGES = Object.keys(texts);
const STORAGE_KEY = 'mp3-splitter-sprache';

let language = detectLanguage();
export const currentLanguage = () => language;

export function setLanguage(next) {
  language = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Speicher gesperrt: Die Wahl gilt dann nur bis zum Schließen.
  }
}

function detectLanguage() {
  let saved = null;
  try {
    saved = globalThis.localStorage?.getItem(STORAGE_KEY);
  } catch {
    // siehe setLanguage
  }
  const preferred = [saved, ...(globalThis.navigator?.languages ?? [])];
  return preferred.map((l) => l?.slice(0, 2).toLowerCase()).find((l) => LANGUAGES.includes(l)) ?? 'de';
}

/** Text in der gewählten Sprache. `{name}` wird aus `params` ersetzt, `count` wählt die Einzahl. */
export function t(key, params = {}) {
  const entry = texts[language][key];
  const template = typeof entry === 'string' ? entry : entry[params.count === 1 ? 'one' : 'other'];
  return template.replace(/\{(\w+)\}/g, (_, name) => params[name]);
}

export const formatNumber = (value) => new Intl.NumberFormat(language).format(value);

export const formatPercent = (part) =>
  new Intl.NumberFormat(language, { style: 'percent' }).format(Math.floor(part * 100) / 100);

/** Übersetzt Elemente mit data-i18n="schlüssel" und data-i18n-attr="attribut:schlüssel …". */
export function translate(root) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const element of root.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of element.dataset.i18nAttr.split(' ')) {
      const [attribute, key] = pair.split(':');
      element.setAttribute(attribute, t(key));
    }
  }
}
