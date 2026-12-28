import { convertToMp3 } from './core/convert.js';
import { formatTime } from './core/time.js';
import { formatNumber, formatPercent, t } from './i18n.js';

/** Ansicht „In MP3 umwandeln“ für Dateien, die noch keine MP3 sind. */
export class ConvertView {
  #find;
  #actions;
  #file = null;
  #audio = null;
  #abort = null;
  #result = null; // { file, kbps, saved }

  /** `actions`: isBusy(), setBusy(an), say(meldung), fail(fehler), save(blob, name), split(datei) */
  constructor(root, actions) {
    this.#find = (id) => root.querySelector(`#convert-${id}`);
    this.#actions = actions;
    this.#find('form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.#convert();
    });
    // Das Ergebnis bleibt erhalten, falls jemand die Bitrate nur versehentlich verstellt.
    this.#find('bitrate').addEventListener('change', () => {
      this.#sayResult();
      this.render();
    });
    this.#find('cancel').addEventListener('click', () => this.#abort?.abort());
    this.#find('download').addEventListener('click', () => {
      actions.save(this.#result.file, this.#result.file.name);
      this.#result.saved = true;
    });
    this.#find('split').addEventListener('click', () => actions.split(this.#result.file));
  }

  get hasUnsavedResult() {
    return this.#result !== null && !this.#result.saved;
  }

  /** Zeigt eine mit `openAudio` geöffnete Datei. */
  open(file, audio) {
    this.close();
    this.#file = file;
    this.#audio = audio;
    this.render();
  }

  close() {
    this.#audio?.input.dispose();
    this.#file = this.#audio = this.#result = null;
  }

  render() {
    if (!this.#audio) return;
    const { codec, duration, sampleRate, channels } = this.#audio;
    const running = this.#abort !== null;
    const finished = this.#isFinished;
    this.#find('name').textContent = this.#file.name;
    this.#find('meta').textContent = [
      formatTime(duration, { hours: duration >= 3600 }),
      codec,
      `${formatNumber(sampleRate / 1000)} kHz`,
      { 1: 'mono', 2: 'stereo', 6: '5.1' }[channels] ?? String(channels),
    ].join(', ');
    this.#find('size').textContent = t('convertSize', {
      size: megabytes((duration * this.#kbps * 1000) / 8),
      original: megabytes(this.#file.size),
    });
    this.#find('bitrate').disabled = running;
    this.#find('reopen').disabled = running;
    this.#find('start').hidden = running || finished;
    this.#find('running').hidden = !running;
    this.#find('result').hidden = running || !finished;
  }

  /** Gibt es ein Ergebnis mit der gerade gewählten Bitrate? */
  get #isFinished() {
    return this.#result?.kbps === this.#kbps;
  }

  #sayResult() {
    const { say } = this.#actions;
    if (this.#isFinished) say({ key: 'convertDone', params: { size: megabytes(this.#result.file.size) } });
    else say();
  }

  get #kbps() {
    return Number(this.#find('bitrate').value);
  }

  async #convert() {
    const { isBusy, setBusy, say, fail } = this.#actions;
    if (isBusy()) return say({ key: 'busy' });
    if (this.#isFinished) return;
    const kbps = this.#kbps;
    this.#abort = new AbortController();
    setBusy(true);
    say();
    this.#showProgress(0);
    this.render();
    this.#find('cancel').focus();
    try {
      const mp3 = await convertToMp3(this.#audio, {
        kbps,
        signal: this.#abort.signal,
        onProgress: (part) => this.#showProgress(part),
      });
      const name = `${this.#file.name.replace(/\.[^.]+$/, '') || 'Audio'}.mp3`;
      this.#result = { file: new File([mp3], name, { type: 'audio/mpeg' }), kbps, saved: false };
      this.#sayResult();
    } catch (error) {
      if (this.#abort.signal.aborted) say({ key: 'convertCanceled' });
      else fail(error);
    } finally {
      this.#abort = null;
      setBusy(false);
      this.render();
      this.#find(this.#isFinished ? 'download' : 'start').focus();
    }
  }

  #showProgress(part) {
    this.#find('progress').value = part;
    this.#find('percent').textContent = formatPercent(part);
  }
}

function megabytes(bytes) {
  const value = bytes / 1e6;
  return formatNumber(value < 10 ? Math.max(0.1, Math.round(value * 10) / 10) : Math.round(value));
}
