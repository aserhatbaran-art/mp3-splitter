import { ascii, readBytes } from './bytes.js';

const FRAMES_V22 = { TT2: 'TIT2', TP1: 'TPE1', TP2: 'TPE2', TAL: 'TALB', TYE: 'TYER', TCO: 'TCON' };
// Diese Angaben gelten nur für die ganze Datei und wären in einem Teil falsch.
const NOT_COPIED = new Set(
  ['TIT2', 'TRCK', 'TLEN', 'TSIZ', 'CHAP', 'CTOC', 'MLLT', 'ETCO', 'SYLT', 'SYTC', 'POSS', 'SEEK', 'ASPI'],
);
const MAX_TAG = 64 << 20;

/** Liest ID3v2-Frames und Kapitelmarken. Fehlerhafte Tags führen nie zum Abbruch. */
export async function readId3(blob) {
  const empty = { version: 3, frames: [], title: '', chapters: [] };
  const head = await readBytes(blob, 0, 10);
  if (head.length < 10 || ascii(head, 0, 3) !== 'ID3' || head[3] < 2 || head[3] > 4) return empty;
  const size = syncsafe(head, 6);
  if (size > MAX_TAG) return empty;

  try {
    const version = head[3];
    const flags = head[5];
    let body = await readBytes(blob, 10, 10 + size);
    // In 2.4 trägt jeder Frame sein eigenes Unsync-Kennzeichen, davor gilt es für den ganzen Tag.
    if (flags & 0x80 && version < 4) body = removeUnsync(body);
    let start = 0;
    if (flags & 0x40 && version === 3) start = 4 + uint32(body, 0);
    if (flags & 0x40 && version === 4) start = syncsafe(body, 0);

    const frames = parseFrames(body.subarray(start), version);
    const title = frames.find((f) => f.id === 'TIT2');
    return {
      version: version === 4 ? 4 : 3,
      frames,
      title: title ? decodeText(content(title, version)) : '',
      chapters: frames
        .filter((f) => f.id === 'CHAP')
        .map((f) => parseChapter(content(f, version), version))
        .filter(Boolean)
        .sort((a, b) => a.start - b.start),
    };
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) return empty;
    throw error;
  }
}

/** Baut den Tag eines Teils: eigener Titel und Tracknummer, alles andere aus dem Original. */
export function buildId3(source, { title, track, total }) {
  const { version } = source;
  const parts = [
    frameBytes('TIT2', 0, encodeText(title), version),
    frameBytes('TRCK', 0, encodeText(`${track}/${total}`), version),
    ...source.frames
      .filter((f) => !NOT_COPIED.has(f.id))
      .map((f) => frameBytes(f.id, f.flags, f.data, version)),
  ];
  const size = parts.reduce((sum, p) => sum + p.length, 0);
  const tag = new Uint8Array(10 + size);
  tag.set([0x49, 0x44, 0x33, version, 0, 0]);
  writeSyncsafe(tag, 6, size);
  let pos = 10;
  for (const part of parts) {
    tag.set(part, pos);
    pos += part.length;
  }
  return tag;
}

function parseFrames(body, version) {
  const frames = [];
  const short = version === 2;
  const headSize = short ? 6 : 10;
  let pos = 0;
  while (pos + headSize <= body.length) {
    const id = ascii(body, pos, short ? 3 : 4);
    if (!/^[A-Z][A-Z0-9]+$/.test(id)) break;
    let size;
    if (short) size = (body[pos + 3] << 16) | (body[pos + 4] << 8) | body[pos + 5];
    else if (version === 4 && !hasHighBit(body, pos + 4)) size = syncsafe(body, pos + 4);
    else size = uint32(body, pos + 4);
    const start = pos + headSize;
    if (start + size > body.length) break;
    const known = short ? FRAMES_V22[id] : id;
    if (known && size) {
      frames.push({
        id: known,
        flags: short ? 0 : (body[pos + 8] << 8) | body[pos + 9],
        data: body.slice(start, start + size),
      });
    }
    pos = start + size;
  }
  return frames;
}

/** Nutzdaten eines Frames ohne die Zusätze von ID3v2.4; komprimierte Frames bleiben ungelesen. */
function content(frame, version) {
  let { data } = frame;
  if (version === 3 && frame.flags & 0xc0) return new Uint8Array(0);
  if (version !== 4) return data;
  if (frame.flags & 0x0c) return new Uint8Array(0);
  if (frame.flags & 0x40) data = data.subarray(1);
  if (frame.flags & 0x01) data = data.subarray(4);
  return frame.flags & 0x02 ? removeUnsync(data) : data;
}

function parseChapter(data, version) {
  const idEnd = data.indexOf(0);
  if (idEnd < 0 || idEnd + 17 > data.length) return null;
  const start = uint32(data, idEnd + 1) / 1000;
  const end = uint32(data, idEnd + 5) / 1000;
  const title = parseFrames(data.subarray(idEnd + 17), version).find((f) => f.id === 'TIT2');
  return { start, end, name: title ? decodeText(content(title, version)) : '' };
}

function decodeText(data) {
  const encoding = ['windows-1252', 'utf-16', 'utf-16be', 'utf-8'][data[0]];
  if (!encoding) return '';
  let bytes = data.subarray(1);
  let label = encoding;
  if (encoding === 'utf-16' && bytes[0] === 0xfe && bytes[1] === 0xff) {
    label = 'utf-16be';
    bytes = bytes.subarray(2);
  }
  return new TextDecoder(label).decode(bytes).split('\0')[0].trim();
}

function encodeText(text) {
  const bytes = new Uint8Array(3 + text.length * 2);
  bytes.set([1, 0xff, 0xfe]); // UTF-16 mit BOM: gültig in 2.3 und 2.4
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(3 + i * 2, text.charCodeAt(i), true);
  return bytes;
}

function frameBytes(id, flags, data, version) {
  const bytes = new Uint8Array(10 + data.length);
  bytes.set(new TextEncoder().encode(id));
  if (version === 4) writeSyncsafe(bytes, 4, data.length);
  else new DataView(bytes.buffer).setUint32(4, data.length);
  bytes[8] = flags >> 8;
  bytes[9] = flags & 255;
  bytes.set(data, 10);
  return bytes;
}

function removeUnsync(data) {
  const out = new Uint8Array(data.length);
  let length = 0;
  for (let i = 0; i < data.length; i++) {
    out[length++] = data[i];
    if (data[i] === 0xff && data[i + 1] === 0) i++;
  }
  return out.subarray(0, length);
}

const hasHighBit = (b, p) => (b[p] | b[p + 1] | b[p + 2] | b[p + 3]) >= 0x80;
const syncsafe = (b, p) => (b[p] << 21) | (b[p + 1] << 14) | (b[p + 2] << 7) | b[p + 3];
const uint32 = (b, p) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(p);
function writeSyncsafe(b, p, value) {
  for (let i = 0; i < 4; i++) b[p + i] = (value >> (21 - 7 * i)) & 0x7f;
}
