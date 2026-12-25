import { crc32, forEachChunk } from './bytes.js';

export class ZipError extends Error {}

const LIMIT = 0xffffffff;
const UTF8_NAMES = 0x0800;

/**
 * Packt Dateien unkomprimiert in ein ZIP (MP3 lässt sich nicht weiter packen).
 * @param {{name: string, blob: Blob}[]} entries
 */
export async function createZip(entries, onProgress = () => {}, now = new Date()) {
  if (entries.length > 0xffff) throw new ZipError('Zu viele Dateien für ein ZIP.');
  const { date, time } = dosDateTime(now);
  const total = entries.reduce((sum, e) => sum + e.blob.size, 0);
  const body = [];
  const directory = [];
  let offset = 0;
  let done = 0;

  for (const { name, blob } of entries) {
    const nameBytes = new TextEncoder().encode(name);
    let crc = 0;
    await forEachChunk(blob, (chunk) => {
      crc = crc32(chunk, crc);
      done += chunk.length;
      onProgress(done / total);
    });

    // Felder, die im lokalen und im zentralen Eintrag identisch sind
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true);
    common.setUint16(2, UTF8_NAMES, true);
    common.setUint16(6, time, true);
    common.setUint16(8, date, true);
    common.setUint32(10, crc, true);
    common.setUint32(14, blob.size, true);
    common.setUint32(18, blob.size, true);
    common.setUint16(22, nameBytes.length, true);

    const central = new DataView(new ArrayBuffer(14));
    central.setUint32(10, offset, true);

    body.push(signature(0x04034b50), common.buffer, nameBytes, blob);
    directory.push(signature(0x02014b50, 20), common.buffer, central.buffer, nameBytes);
    offset += 30 + nameBytes.length + blob.size;
    if (offset > LIMIT) throw new ZipError('Das ZIP würde größer als 4 GB. Lade die Teile einzeln.');
  }

  const directoryBlob = new Blob(directory);
  if (offset + directoryBlob.size > LIMIT) {
    throw new ZipError('Das ZIP würde größer als 4 GB. Lade die Teile einzeln.');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directoryBlob.size, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, directoryBlob, end.buffer], { type: 'application/zip' });
}

function signature(value, versionMadeBy) {
  const view = new DataView(new ArrayBuffer(versionMadeBy === undefined ? 4 : 6));
  view.setUint32(0, value, true);
  if (versionMadeBy !== undefined) view.setUint16(4, versionMadeBy, true);
  return view.buffer;
}

function dosDateTime(d) {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  };
}
