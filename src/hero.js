import { t } from './i18n.js';
import { drawBars, drawStrip, prepareCanvas, readTheme } from './tape.js';

const PARTS = [
  { key: 'hero1', from: 0, to: 0.24 },
  { key: 'hero2', from: 0.24, to: 0.78 },
  { key: 'hero3', from: 0.78, to: 1 },
];
const GAP = 7;
const GAP_WIDE = 14;

/** Startbild: Ein Band, das sich beim Laden einmal in drei Teile trennt und beim Ziehen aufgeht. */
export class Hero {
  #canvas;
  #gap = 0;
  #target = GAP;
  #frame = 0;
  #still = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(canvas) {
    this.#canvas = canvas;
    if (this.#still.matches) this.#gap = GAP;
    new ResizeObserver(() => this.#animate()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.#animate());
  }

  set dragging(value) {
    this.#target = value ? GAP_WIDE : GAP;
    if (this.#still.matches) this.#gap = this.#target;
    this.#animate();
  }

  /** Nach einem Sprachwechsel aufrufen. */
  refresh() {
    this.#animate();
  }

  #animate() {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#gap += (this.#target - this.#gap) * 0.09;
      if (Math.abs(this.#target - this.#gap) < 0.05) this.#gap = this.#target;
      this.#draw();
      if (this.#gap !== this.#target) this.#animate();
    });
  }

  #draw() {
    const { ctx, width, height } = prepareCanvas(this.#canvas);
    if (!width) return;
    const theme = readTheme();
    PARTS.forEach(({ key, from, to }, i) => {
      const x0 = i ? from * width : -this.#gap;
      const x1 = i < PARTS.length - 1 ? to * width : width + this.#gap;
      const active = i === 1;
      drawStrip(ctx, theme, { x0, x1, height, active, label: t(key), gap: this.#gap, radius: 8 });
      drawBars(ctx, {
        from: x0 + this.#gap + 8,
        to: x1 - this.#gap - 8,
        height,
        levelAt: (x) => speech(x / width),
        colorAt: () => (active ? theme.activeBar : theme.bar),
      });
    });
  }
}

/** Fester, sprachähnlicher Pegelverlauf. */
function speech(t) {
  const phrase = Math.abs(Math.sin(t * 23) * Math.sin(t * 7.3 + 1));
  const syllable = 0.55 + 0.45 * Math.sin(t * 611) * Math.sin(t * 293);
  return 0.08 + 0.9 * phrase ** 0.6 * syllable;
}
