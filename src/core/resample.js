import { UserError } from './errors.js';

const ZERO_CROSSINGS = 48;
const PASSBAND = 0.94;
const KAISER_BETA = 9; // rund 90 dB Sperrdämpfung
const MIN_RATE = 4000;
const MAX_RATE = 384000;
const MAX_KERNEL_VALUES = 2e6; // Krumme Raten wie 383999 Hz bräuchten sonst Hunderte MB.

/**
 * Rechnet Ton stückweise auf eine andere Abtastrate um. Ein Tiefpass entfernt vorher alles, was die
 * neue Rate nicht darstellen kann; sonst entstünden aus Ultraschall hörbare Störtöne.
 */
export class Resampler {
  #step;
  #phases;
  #half;
  #kernels;
  #buffers;
  #index;
  #phase = 0;
  #ratio;
  #consumed = 0;
  #produced = 0;

  constructor(from, to, channels) {
    const divisor = gcd(from, to);
    const cutoff = Math.min(1, to / from) * PASSBAND;
    this.#ratio = to / from;
    this.#step = from / divisor;
    this.#phases = to / divisor;
    this.#half = Math.ceil(ZERO_CROSSINGS / cutoff);
    if (!(from >= MIN_RATE && from <= MAX_RATE) || this.#phases * this.#half * 2 > MAX_KERNEL_VALUES) {
      throw new UserError('convertRate', { rate: from });
    }
    this.#kernels = Array.from({ length: this.#phases }, (_, p) => makeKernel(this.#half, cutoff, p / this.#phases));
    // Stille vorab, damit das erste Ergebnis genau auf dem ersten Sample liegt
    this.#index = this.#half - 1;
    this.#buffers = Array.from({ length: channels }, () => new Float32Array(this.#index));
  }

  /** Nimmt je Kanal ein Float32Array und liefert, was sich daraus schon berechnen lässt. */
  add(channels) {
    this.#consumed += channels[0].length;
    return this.#run(channels);
  }

  /** Liefert den Rest, sodass die Gesamtlänge genau zur Eingabe passt. */
  finish() {
    const missing = Math.round(this.#consumed * this.#ratio) - this.#produced;
    const padding = this.#half + Math.ceil(this.#step / this.#phases);
    return this.#run(this.#buffers.map(() => new Float32Array(padding))).map((data) => data.subarray(0, missing));
  }

  #run(channels) {
    const half = this.#half;
    const buffers = this.#buffers.map((old, c) => {
      const joined = new Float32Array(old.length + channels[c].length);
      joined.set(old);
      joined.set(channels[c], old.length);
      return joined;
    });
    const available = buffers[0].length - half; // letzte Position mit vollständiger Umgebung
    const capacity = Math.max(0, Math.ceil(((available - this.#index) * this.#phases) / this.#step) + 1);
    const outputs = buffers.map(() => new Float32Array(capacity));
    let count = 0;
    while (this.#index < available) {
      const kernel = this.#kernels[this.#phase];
      const start = this.#index - half + 1;
      for (let c = 0; c < buffers.length; c++) {
        const data = buffers[c];
        let sum = 0;
        for (let k = 0; k < kernel.length; k++) sum += data[start + k] * kernel[k];
        outputs[c][count] = sum;
      }
      count++;
      this.#phase += this.#step;
      this.#index += Math.floor(this.#phase / this.#phases);
      this.#phase %= this.#phases;
    }
    const used = Math.min(buffers[0].length, this.#index - half + 1);
    this.#buffers = buffers.map((data) => data.slice(used));
    this.#index -= used;
    this.#produced += count;
    return outputs.map((data) => data.subarray(0, count));
  }
}

/** Sinc-Tiefpass mit Kaiser-Fenster für eine Position zwischen zwei Samples. */
function makeKernel(half, cutoff, fraction) {
  const kernel = Float64Array.from({ length: 2 * half }, (_, k) => {
    const distance = k - half + 1 - fraction;
    const edge = distance / half;
    if (Math.abs(edge) >= 1) return 0;
    const x = Math.PI * cutoff * distance;
    return (x ? Math.sin(x) / x : 1) * bessel(KAISER_BETA * Math.sqrt(1 - edge * edge));
  });
  const sum = kernel.reduce((a, b) => a + b, 0);
  return kernel.map((value) => value / sum);
}

function bessel(x) {
  let term = 1;
  let sum = 1;
  for (let k = 1; term > sum * 1e-12; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
