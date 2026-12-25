import { BIN_SECONDS } from './analysis.js';
import { formatTime } from './core/time.js';
import { BAR_PIXELS, drawBars, drawStrip, prepareCanvas, readTheme } from './tape.js';

const RULER_HEIGHT = 24;
const MIN_VIEW = 2;
const TICK_STEPS = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200];

/** Zeigerposition relativ zum Element; `offsetX` ist bei skalierter Anzeige unzuverlässig. */
const pointerX = (e) => e.clientX - e.currentTarget.getBoundingClientRect().left;

/** Interaktive Wellenform mit Zoom, Schnittkanten und Übersicht. Kennt den Zustand nur lesend. */
export class Waveform {
  #canvas;
  #overview;
  #playhead;
  #on;
  #theme = readTheme();
  #duration = 1;
  #peaks = new Float32Array(0);
  #gain = 1;
  #view = { from: 0, to: 1 };
  #parts = [];
  #selected = null;
  #position = 0;
  #hover = null;
  #drag = null;
  #frame = 0;

  /** @param on Rückrufe: seek(t), select(id), dragStart(edge), drag(t), dragEnd(), dragCancel(), view({zoomed}) */
  constructor({ canvas, overview, playhead }, on) {
    this.#canvas = canvas;
    this.#overview = overview;
    this.#playhead = playhead;
    this.#on = on;

    canvas.addEventListener('pointerdown', (e) => this.#pointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.#pointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.#pointerUp(e));
    canvas.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.#drag?.pointer) this.#cancelDrag();
    });
    canvas.addEventListener('pointerleave', () => this.#setHover(null));
    canvas.addEventListener('wheel', (e) => this.#wheel(e), { passive: false });

    const moveView = (e) => {
      const time = (pointerX(e) / overview.clientWidth) * this.#duration;
      const span = this.#view.to - this.#view.from;
      this.#setView(time - span / 2, time + span / 2);
    };
    overview.addEventListener('pointerdown', (e) => {
      overview.setPointerCapture(e.pointerId);
      moveView(e);
    });
    overview.addEventListener('pointermove', (e) => {
      if (overview.hasPointerCapture(e.pointerId)) moveView(e);
    });

    new ResizeObserver(() => this.redraw()).observe(canvas);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      this.#theme = readTheme();
      this.redraw();
    });
  }

  open(duration, peaks) {
    this.#duration = duration;
    this.#peaks = peaks;
    this.#gain = 1;
    this.#cancelDrag();
    this.#setView(0, duration);
  }

  /** Nach neuen Analysedaten aufrufen. */
  peaksChanged(loudest) {
    this.#gain = loudest > 0.01 ? 1 / loudest : 1;
    this.redraw();
  }

  update(parts, selected) {
    this.#parts = parts;
    this.#selected = selected;
    this.redraw();
  }

  setPosition(time, follow) {
    this.#position = time;
    const { from, to } = this.#view;
    if (follow && !this.#drag && (time > to || time < from)) {
      const start = time - (to - from) * 0.1;
      this.#setView(start, start + to - from);
    }
    this.#placePlayhead();
  }

  zoom(factor, center = this.#centerForZoom()) {
    const { from, to } = this.#view;
    const span = Math.min(this.#duration, Math.max(Math.min(MIN_VIEW, this.#duration), (to - from) * factor));
    const start = center - ((center - from) / (to - from)) * span;
    this.#setView(start, start + span);
  }

  showAll() {
    this.#setView(0, this.#duration);
  }

  /** Zeigt ein Teil, falls es gerade nicht im Bild ist. */
  reveal({ start, end }) {
    const { from, to } = this.#view;
    if (end > from && start < to) return;
    const begin = start - (to - from) * 0.1;
    this.#setView(begin, begin + to - from);
  }

  redraw() {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
    });
  }

  #centerForZoom() {
    const { from, to } = this.#view;
    return this.#position >= from && this.#position <= to ? this.#position : (from + to) / 2;
  }

  #setView(from, to) {
    const span = Math.min(to - from, this.#duration);
    const start = Math.max(0, Math.min(from, this.#duration - span));
    this.#view = { from: start, to: start + span };
    this.#on.view({ zoomed: span < this.#duration - 1e-6 });
    this.redraw();
  }

  #x(time) {
    const { from, to } = this.#view;
    return ((time - from) / (to - from)) * this.#canvas.clientWidth;
  }

  #time(x) {
    const { from, to } = this.#view;
    const time = from + (x / this.#canvas.clientWidth) * (to - from);
    return Math.max(0, Math.min(this.#duration, time));
  }

  // --- Zeichnen ---

  #draw() {
    const { ctx, width, height } = prepareCanvas(this.#canvas);
    if (!width) return;
    const tape = height - RULER_HEIGHT;
    const { from, to } = this.#view;
    const theme = this.#theme;
    const visible = this.#parts
      .map((part, index) => ({ part, index, x0: this.#x(part.start), x1: this.#x(part.end) }))
      .filter(({ x0, x1 }) => x1 > 0 && x0 < width);

    // Das gewählte Teil liegt oben, damit es auch bei Überschneidungen ganz zu sehen ist.
    visible.sort((a, b) => (a.part.id === this.#selected) - (b.part.id === this.#selected));
    for (const { part, index, x0, x1 } of visible) {
      drawStrip(ctx, theme, {
        x0,
        x1,
        height: tape,
        active: part.id === this.#selected,
        label: `${index + 1} ${part.name}`,
      });
    }

    const colors = new Array(Math.ceil(width) + 1).fill(theme.outside);
    for (const { part, x0, x1 } of visible) {
      const color = part.id === this.#selected ? theme.activeBar : theme.bar;
      colors.fill(color, Math.max(0, Math.floor(x0)), Math.max(0, Math.ceil(x1)));
    }
    const secondsPerPixel = (to - from) / width;
    drawBars(ctx, {
      from: 0,
      to: width,
      height: tape,
      levelAt: (x) => this.#level(from + x * secondsPerPixel, from + (x + BAR_PIXELS) * secondsPerPixel),
      colorAt: (x) => colors[x],
    });

    this.#drawOverlaps(ctx, visible, tape);
    this.#drawGrips(ctx, visible, tape);
    this.#drawRuler(ctx, width, tape);
    this.#placePlayhead();
    this.#drawOverview();
  }

  #level(t0, t1) {
    const first = Math.floor(t0 / BIN_SECONDS);
    const last = Math.min(this.#peaks.length, Math.max(first + 1, Math.ceil(t1 / BIN_SECONDS)));
    let max = 0;
    for (let i = first; i < last; i++) if (this.#peaks[i] > max) max = this.#peaks[i];
    return Math.min(1, max * this.#gain) ** 0.8;
  }

  #drawOverlaps(ctx, visible, tape) {
    ctx.fillStyle = this.#theme.warning;
    const sorted = [...visible].sort((a, b) => a.x0 - b.x0);
    let reached = -Infinity;
    for (const { x0, x1 } of sorted) {
      const width = Math.min(reached, x1) - x0;
      if (width > 0.5) ctx.fillRect(x0, tape - 5, Math.max(2, width), 5);
      reached = Math.max(reached, x1);
    }
  }

  #drawGrips(ctx, visible, tape) {
    const grips = visible
      .filter(({ part }) => part.id === this.#selected)
      .flatMap(({ x0, x1 }) => [x0, x1]);
    if (this.#hover) grips.push(this.#x(this.#hover.time));
    for (const x of grips) {
      ctx.fillStyle = this.#theme.background;
      ctx.beginPath();
      ctx.roundRect(x - 5, tape / 2 - 16, 10, 32, 5);
      ctx.fill();
      ctx.fillStyle = this.#theme.label;
      ctx.beginPath();
      ctx.roundRect(x - 3, tape / 2 - 14, 6, 28, 3);
      ctx.fill();
    }
  }

  #drawRuler(ctx, width, tape) {
    const { from, to } = this.#view;
    const perPixel = (to - from) / width;
    const step = TICK_STEPS.find((s) => s / perPixel >= 84) ?? Math.ceil((perPixel * 84) / 3600) * 3600;
    ctx.fillStyle = this.#theme.outside;
    ctx.font = `12px ${this.#theme.font}`;
    ctx.textBaseline = 'alphabetic';
    for (let n = Math.ceil(from / step); n * step <= to; n++) {
      const x = this.#x(n * step);
      ctx.fillRect(x, tape + 4, 1, 5);
      const label = formatTime(n * step, { digits: step < 1 ? 1 : 0 });
      const labelWidth = ctx.measureText(label).width;
      ctx.fillText(label, Math.max(0, Math.min(width - labelWidth, x - labelWidth / 2)), tape + 21);
    }
  }

  #drawOverview() {
    if (!this.#overview.clientWidth) return;
    const { ctx, width, height } = prepareCanvas(this.#overview);
    const theme = this.#theme;
    const scale = width / this.#duration;
    ctx.fillStyle = theme.strip;
    for (const { start, end } of this.#parts) {
      ctx.fillRect(start * scale + 0.5, 0, Math.max(1, (end - start) * scale - 1), height);
    }
    drawBars(ctx, {
      from: 0,
      to: width,
      height,
      top: 0,
      levelAt: (x) => this.#level(x / scale, (x + BAR_PIXELS) / scale),
      colorAt: () => theme.bar,
    });
    const x0 = this.#view.from * scale;
    const x1 = this.#view.to * scale;
    ctx.strokeStyle = theme.label;
    ctx.lineWidth = 2;
    ctx.strokeRect(x0 + 1, 1, Math.max(4, x1 - x0) - 2, height - 2);
  }

  #placePlayhead() {
    const x = this.#x(this.#position);
    const inside = x >= -1 && x <= this.#canvas.clientWidth + 1;
    this.#playhead.hidden = !inside;
    if (inside) this.#playhead.style.transform = `translateX(${x}px)`;
  }

  // --- Bedienung ---

  /** Nächste Schnittkante; berühren sich zwei Teile, entscheidet die Seite des Zeigers. */
  #edgeAt(x, pointerType) {
    const reach = pointerType === 'mouse' ? 7 : 18;
    let best = null;
    for (const part of this.#parts) {
      for (const side of ['start', 'end']) {
        const edgeX = this.#x(part[side]);
        const distance = Math.abs(x - edgeX);
        if (distance > reach) continue;
        const facing = side === 'end' ? x <= edgeX : x > edgeX;
        const score = distance + (facing ? 0 : 0.5) - (part.id === this.#selected ? 0.25 : 0);
        if (!best || score < best.score) best = { id: part.id, side, time: part[side], score };
      }
    }
    return best;
  }

  #setHover(edge) {
    if (edge?.time === this.#hover?.time) return;
    this.#hover = edge;
    this.#canvas.style.cursor = edge ? 'ew-resize' : '';
    this.redraw();
  }

  #pointerDown(e) {
    if (e.button !== 0 || this.#drag) return;
    this.#canvas.setPointerCapture(e.pointerId);
    this.#drag = {
      pointer: e.pointerId,
      x: pointerX(e),
      edge: this.#edgeAt(pointerX(e), e.pointerType),
      view: this.#view,
      moved: false,
    };
  }

  #pointerMove(e) {
    const drag = this.#drag;
    if (!drag) {
      this.#setHover(e.pointerType === 'mouse' ? this.#edgeAt(pointerX(e), 'mouse') : null);
      return;
    }
    if (e.pointerId !== drag.pointer) return;
    if (!drag.moved) {
      if (Math.abs(pointerX(e) - drag.x) < 4) return;
      drag.moved = true;
      if (drag.edge) this.#on.dragStart(drag.edge);
    }
    if (drag.edge) {
      // Abstand zum Greifpunkt beibehalten, damit die Kante nicht springt
      const time = this.#time(this.#x(drag.edge.time) + pointerX(e) - drag.x);
      this.#on.drag(time);
      this.#hover = { ...drag.edge, time };
    } else {
      const { from, to } = drag.view;
      const shift = ((drag.x - pointerX(e)) / this.#canvas.clientWidth) * (to - from);
      this.#setView(from + shift, to + shift);
    }
  }

  #pointerUp(e) {
    const drag = this.#drag;
    if (!drag || e.pointerId !== drag.pointer) return;
    this.#drag = null;
    this.#hover = null;
    if (drag.moved) {
      if (drag.edge) this.#on.dragEnd();
      this.redraw();
      return;
    }
    const time = this.#time(pointerX(e));
    const hit = this.#parts.filter((p) => time >= p.start && time < p.end);
    this.#on.select((hit.find((p) => p.id === this.#selected) ?? hit[0])?.id ?? null);
    this.#on.seek(time);
  }

  #cancelDrag() {
    if (this.#drag?.moved && this.#drag.edge) this.#on.dragCancel();
    this.#drag = null;
    this.#hover = null;
    this.redraw();
  }

  #wheel(e) {
    // Strg + Mausrad und Zwei-Finger-Zoom auf dem Touchpad; normales Scrollen bleibt der Seite.
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(0.4, Math.abs(e.deltaY) / 100)), this.#time(pointerX(e)));
      return;
    }
    const delta = e.shiftKey ? e.deltaY || e.deltaX : e.deltaX;
    const { from, to } = this.#view;
    if (Math.abs(delta) < Math.abs(e.shiftKey ? 0 : e.deltaY) || !delta || to - from >= this.#duration) return;
    e.preventDefault();
    const shift = (delta / this.#canvas.clientWidth) * (to - from);
    this.#setView(from + shift, to + shift);
  }
}
