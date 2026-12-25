import { cutMp3 } from './core/mp3.js';

/**
 * Spielt Ausschnitte ab. Statt im Original zu springen (bei VBR im Browser ungenau), wird der
 * Ausschnitt mit derselben Funktion geschnitten wie der Export: Zu hören ist genau das Ergebnis.
 */
export class Player {
  #audio;
  #onChange;
  #info = null;
  #url = '';
  #request = 0;
  #base = 0;
  #end = 0;
  #loaded = false;
  #position = 0;

  constructor(audio, onChange) {
    this.#audio = audio;
    this.#onChange = onChange;
    const tick = () => {
      if (audio.paused) return;
      this.#position = Math.min(this.#end, this.#base + audio.currentTime);
      onChange();
      requestAnimationFrame(tick);
    };
    audio.addEventListener('play', () => requestAnimationFrame(tick));
    audio.addEventListener('pause', onChange);
    audio.addEventListener('ended', () => {
      this.#position = this.#end;
      this.#loaded = false;
      onChange();
    });
  }

  get position() {
    return this.#position;
  }

  get playing() {
    return !this.#audio.paused;
  }

  open(info) {
    this.#unload();
    this.#info = info;
    this.#position = 0;
    this.#onChange();
  }

  async play(from, to = this.#info.duration) {
    const request = ++this.#request;
    const blob = await cutMp3(this.#info, from, to);
    if (request !== this.#request) return;
    this.#unload();
    this.#url = URL.createObjectURL(blob);
    this.#audio.src = this.#url;
    this.#base = from;
    this.#end = to;
    this.#position = from;
    this.#loaded = true;
    await this.#start();
  }

  async toggle() {
    if (this.playing) this.pause();
    else if (this.#loaded) await this.#start();
    else await this.play(this.#position >= this.#info.duration - 0.1 ? 0 : this.#position);
  }

  pause() {
    this.#request++;
    this.#audio.pause();
  }

  async seek(time) {
    if (this.playing) {
      await this.play(Math.min(time, this.#info.duration - 0.1));
    } else {
      this.#request++;
      this.#loaded = false;
      this.#position = time;
      this.#onChange();
    }
  }

  async #start() {
    try {
      await this.#audio.play();
    } catch (error) {
      // AbortError: inzwischen gestoppt. NotAllowedError: Safari verlangt einen weiteren Tipp.
      if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') throw error;
      this.#onChange();
    }
  }

  #unload() {
    this.#request++;
    this.#loaded = false;
    this.#audio.pause();
    if (!this.#url) return;
    this.#audio.removeAttribute('src');
    this.#audio.load();
    URL.revokeObjectURL(this.#url);
    this.#url = '';
  }
}
