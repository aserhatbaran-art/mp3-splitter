/* Zeichnet Audiodaten als Tonband: Jedes Teil ist ein eigener Streifen mit sichtbarer Schnittfuge. */

const BAR = 2;
const BAR_STEP = 4;
const LABEL_HEIGHT = 24;

export function readTheme() {
  const style = getComputedStyle(document.documentElement);
  const color = (name) => style.getPropertyValue(`--${name}`).trim();
  return {
    font: getComputedStyle(document.body).fontFamily,
    strip: color('toenung'),
    bar: color('primaer'),
    label: color('ueberschrift'),
    activeStrip: color('primaer-text'),
    activeBar: color('auf-primaer-text'),
    outside: color('text'),
    warning: color('sekundaer'),
    background: color('hintergrund'),
  };
}

/** Passt die Canvas-Auflösung an die Anzeigegröße an und liefert den Kontext in CSS-Pixeln. */
export function prepareCanvas(canvas) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(width * ratio);
  const h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

export function drawStrip(ctx, theme, { x0, x1, height, active, label, gap = 1.5, radius = 6 }) {
  const inset = x1 - x0 > 4 * gap ? gap : 0;
  const width = Math.max(1, x1 - x0 - 2 * inset);
  ctx.fillStyle = active ? theme.activeStrip : theme.strip;
  ctx.beginPath();
  ctx.roundRect(x0 + inset, 0, width, height, Math.min(radius, width / 2));
  ctx.fill();
  if (!label || width < 26) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0 + inset, 0, width - 6, LABEL_HEIGHT);
  ctx.clip();
  ctx.fillStyle = active ? theme.activeBar : theme.label;
  ctx.font = `600 13px ${theme.font}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, Math.max(x0 + inset, 0) + 8, LABEL_HEIGHT / 2 + 2);
  ctx.restore();
}

/** `levelAt(x)` liefert 0..1 für den Balken ab Pixel x, `colorAt(x)` dessen Farbe. */
export function drawBars(ctx, { from, to, height, top = LABEL_HEIGHT, levelAt, colorAt }) {
  const middle = (top + height) / 2;
  const space = height - top - 8;
  for (let x = Math.ceil(from / BAR_STEP) * BAR_STEP; x + BAR <= to; x += BAR_STEP) {
    const size = Math.max(2, levelAt(x) * space);
    ctx.fillStyle = colorAt(x);
    ctx.fillRect(x, middle - size / 2, BAR, size);
  }
}

export const BAR_PIXELS = BAR_STEP;
