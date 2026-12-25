const CHUNK = 1 << 20;

/** Liest einen Blob stückweise, damit auch sehr große Dateien wenig Speicher brauchen. */
export async function forEachChunk(blob, visit) {
  for (let pos = 0; pos < blob.size; pos += CHUNK) {
    visit(await readBytes(blob, pos, Math.min(blob.size, pos + CHUNK)));
  }
}

export async function readBytes(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function makeTable(polynomial) {
  return Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ polynomial : c >>> 1;
    return c >>> 0;
  });
}

const CRC32 = makeTable(0xedb88320);
const CRC16 = makeTable(0xa001);

/** ZIP-Prüfsumme; Startwert 0, Zwischenergebnisse können weitergereicht werden. */
export function crc32(bytes, previous = 0) {
  let c = ~previous >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC32[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** Prüfsumme des LAME-Infoblocks. */
export function crc16(bytes, previous = 0) {
  let c = previous;
  for (let i = 0; i < bytes.length; i++) c = CRC16[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c;
}

export function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}
