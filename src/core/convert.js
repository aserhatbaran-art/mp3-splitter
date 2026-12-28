import { UserError } from './errors.js';
import { cutMp3, scanMp3 } from './mp3.js';
import { Resampler } from './resample.js';

/*
 * Umwandlung in MP3 mit fester Bitrate.
 *
 * Mediabunny liest die Datei stückweise, der Browser dekodiert (WebCodecs), LAME kodiert in einem
 * eigenen Worker. Den Info-Tag schreibt danach `cutMp3`, damit Player die Stille überspringen, die
 * der Encoder am Anfang und Ende hinzufügt. Das Ergebnis beginnt samplegenau wie das Original. Nur bei
 * AAC, Vorbis und Opus können am Ende bis zu rund 40 ms Stille aus dem letzten Frame übrig bleiben.
 */

const VENDOR = '../../vendor/mediabunny/';
const LAME_DELAY = 576 + 529; // Encoder und Decoder zusammen, in Samples
const MP3_RATES = [32000, 44100, 48000]; // MPEG 1; nur damit sind alle Bitraten möglich

let library = null;

/** Lädt Mediabunny und LAME erst bei Bedarf: Zum Schneiden werden die 1,6 MB nicht gebraucht. */
function loadLibrary() {
  library ??= Promise.all([
    import(`${VENDOR}mediabunny.min.mjs`),
    import(`${VENDOR}mediabunny-mp3-encoder.min.mjs`),
  ]).then(
    ([mediabunny, { registerMp3Encoder }]) => {
      if (globalThis.document) {
        // Ohne diese Angabe startet der Encoder aus einer blob:-Adresse, und die verbietet die CSP.
        globalThis[Symbol.for('@mediabunny/mp3-encoder:workerUrl')] = new URL(
          `${VENDOR}mediabunny-mp3-encoder.worker.js`,
          import.meta.url,
        );
      }
      registerMp3Encoder();
      return mediabunny;
    },
    (error) => {
      library = null;
      throw error;
    },
  );
  return library;
}

/** Öffnet eine Audiodatei und prüft, ob dieser Browser sie umwandeln kann. */
export async function openAudio(blob) {
  const lib = await loadLibrary();
  // Bewusst ohne HLS: Eine Playlist könnte auf fremde Adressen verweisen.
  const formats = [lib.MP4, lib.QTFF, lib.WAVE, lib.FLAC, lib.OGG, lib.ADTS, lib.MP3, lib.WEBM, lib.MATROSKA];
  const input = new lib.Input({ source: new lib.BlobSource(blob), formats });
  try {
    if (!(await input.canRead())) throw new UserError('convertUnsupported');
    const isMp3 = (await input.getFormat()) === lib.MP3;
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new UserError('convertNoAudio');
    const codec = await track.getCodec();
    if (!codec) throw new UserError('convertUnsupported');
    if (!isMp3 && !(await track.canDecode())) throw new UserError('convertUndecodable', { codec: codecName(codec) });
    return {
      input,
      track,
      isMp3,
      codec: codecName(codec),
      duration: (await track.getDurationFromMetadata()) ?? (await track.computeDuration()),
      sampleRate: await track.getSampleRate(),
      channels: await track.getNumberOfChannels(),
    };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

/** Wandelt eine mit `openAudio` geöffnete Datei um und liefert die MP3-Datei als Blob. */
export async function convertToMp3({ input, track, duration }, { kbps, signal, onProgress = () => {} }) {
  const lib = await loadLibrary();
  const pieces = [];
  let size = 0;
  const target = new lib.StreamTarget(
    new WritableStream({
      write({ data, position }) {
        if (position !== size) throw new Error('MP3 chunks out of order');
        size += data.length;
        pieces.push(new Blob([data])); // Große Blobs lagert der Browser auf die Festplatte aus.
      },
    }),
    { chunked: true },
  );
  const output = new lib.Output({ format: new lib.Mp3OutputFormat({ xingHeader: false }), target });
  const encoder = new lib.AudioSampleSource({
    codec: 'mp3',
    quality: new lib.Quality({ bitrate: kbps * 1000, bitrateMode: 'constant' }),
  });
  output.addAudioTrack(encoder);
  output.setMetadataTags(await readTags(input));

  let adapter = null;
  let rate = 0;
  let frames = 0;
  const encode = async (sample) => {
    if (!sample) return;
    try {
      sample.setTimestamp(frames / rate);
      frames += sample.numberOfFrames;
      await encoder.add(sample);
    } finally {
      sample.close();
    }
  };

  try {
    await output.start();
    for await (const decoded of new lib.AudioSampleSink(track).samples(0)) {
      const time = decoded.timestamp;
      let sample = null;
      try {
        signal?.throwIfAborted();
        sample = withoutPreroll(decoded);
        if (!sample) continue;
        if (!rate) {
          rate = targetRate(sample.sampleRate);
          adapter = makeAdapter(lib, sample, rate);
        }
        await encode(adapter ? adapter.add(sample) : sample);
      } finally {
        decoded.close();
        sample?.close();
      }
      onProgress(Math.min(1, Math.max(0, time / duration)));
    }
    if (adapter) await encode(adapter.finish());
    if (!frames) throw new UserError('noSound');
    encoder.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  }

  const raw = new Blob(pieces);
  const info = await scanMp3(raw);
  Object.assign(info, { skipStart: LAME_DELAY, rawEnd: LAME_DELAY + frames });
  const id3 = raw.slice(0, info.offsets[0]);
  const mp3 = await cutMp3(info, 0, frames / rate, { id3, checksum: true });
  signal?.throwIfAborted();
  return mp3;
}

export function targetRate(rate) {
  if (MP3_RATES.includes(rate)) return rate;
  return rate % 44100 === 0 || 44100 % rate === 0 ? 44100 : 48000;
}

/** Schneidet ab, was vor dem Zeitpunkt 0 liegt: Anlauf des Decoders, kein Inhalt. */
function withoutPreroll(sample) {
  const skip = Math.round(-sample.timestamp * sample.sampleRate);
  if (skip <= 0) return sample;
  return skip < sample.numberOfFrames ? sample.trim(skip, sample.numberOfFrames) : null;
}

/** Passt Abtastrate und Kanalzahl an; null, wenn das Original schon passt. */
function makeAdapter(lib, { sampleRate, numberOfChannels }, rate) {
  if (sampleRate === rate && numberOfChannels <= 2) return null;
  if (numberOfChannels > 2 && numberOfChannels !== 6) {
    throw new UserError('convertChannels', { channels: numberOfChannels });
  }
  const resampler = sampleRate === rate ? null : new Resampler(sampleRate, rate, Math.min(2, numberOfChannels));
  const toSample = (channels) => {
    const length = channels[0].length;
    if (!length) return null;
    const data = new Float32Array(length * channels.length);
    channels.forEach((channel, c) => data.set(channel, c * length));
    return new lib.AudioSample({
      data,
      format: 'f32-planar',
      numberOfChannels: channels.length,
      sampleRate: rate,
      timestamp: 0,
    });
  };
  return {
    add(sample) {
      const planes = Array.from({ length: numberOfChannels }, (_, planeIndex) => {
        const plane = new Float32Array(sample.numberOfFrames);
        sample.copyTo(plane, { planeIndex, format: 'f32-planar' });
        return plane;
      });
      const channels = numberOfChannels === 6 ? toStereo(planes) : planes;
      return toSample(resampler ? resampler.add(channels) : channels);
    },
    finish: () => (resampler ? toSample(resampler.finish()) : null),
  };
}

/** 5.1 auf Stereo nach ITU-R BS.775, so abgesenkt, dass nichts übersteuert. */
export function toStereo([left, right, center, , backLeft, backRight]) {
  const gain = 1 / (1 + 2 * Math.SQRT1_2);
  const mix = (front, back) => front.map((v, i) => gain * (v + Math.SQRT1_2 * (center[i] + back[i])));
  return [mix(left, backLeft), mix(right, backRight)];
}

/** Titel, Interpret, Cover usw. Fehlerhafte Angaben verhindern die Umwandlung nicht. */
async function readTags(input) {
  try {
    const { raw, creationTime, ...tags } = await input.getMetadataTags();
    return tags;
  } catch (error) {
    console.warn('Tags nicht lesbar', error);
    return {};
  }
}

const codecName = (codec) => (codec.startsWith('pcm-') ? 'PCM' : codec.toUpperCase());
