const CLOCK = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)$/;
const UNITS =
  /^(?:(\d+)\s*(?:h|std\.?|stunden?|sa\.?|saat))?\s*(?:(\d+)\s*(?:m|min\.?|minuten?|dk\.?|dakika))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sek\.?|sec\.?|sekunden?|sn\.?|saniye))?$/;

/**
 * Liest eine Zeitangabe in Sekunden.
 * Erlaubt: 1:02:03,5 – 62:03 – 90 – 1h 2m 3s – 1 Std 5 Min – 1 sa 5 dk
 * Liefert null, wenn der Text keine gültige Zeit ist.
 */
export function parseTime(input) {
  const text = String(input).trim().toLowerCase().replaceAll('i\u0307', 'i').replace(',', '.'); // „İ“ wird zu i + Punkt
  if (!text) return null;

  const clock = CLOCK.exec(text);
  const match = clock ?? UNITS.exec(text);
  if (!match) return null;

  const [, h, m, s] = match;
  const hours = Number(h ?? 0);
  const minutes = Number(m ?? 0);
  const seconds = Number(s ?? 0);
  if (clock) {
    if (m !== undefined && seconds >= 60) return null;
    if (h !== undefined && minutes >= 60) return null;
  }
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) ? total : null;
}

/** Formatiert Sekunden als 1:02:03,50 bzw. 2:03,50. */
export function formatTime(seconds, { hours = false, digits = 2 } = {}) {
  const scale = 10 ** digits;
  const units = Math.max(0, Math.round(seconds * scale));
  const whole = Math.floor(units / scale);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  const fraction = digits ? `,${String(units % scale).padStart(digits, '0')}` : '';
  return h || hours
    ? `${h}:${String(m).padStart(2, '0')}:${s}${fraction}`
    : `${m}:${s}${fraction}`;
}
