/* Trägt Dateiliste und Inhalts-Hash in sw.js ein. Ohne neuen Hash bekämen Nutzer kein Update. */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const swPath = new URL('sw.js', root);
const BLOCK = /(\/\/ <erzeugt>\n)[\s\S]*?(\/\/ <\/erzeugt>)/;

export function currentServiceWorker() {
  return readFileSync(swPath, 'utf8').replaceAll('\r\n', '\n');
}

export function expectedServiceWorker() {
  const files = ['src', 'icons', 'vendor'].flatMap((dir) =>
    readdirSync(new URL(dir, root), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && (dir !== 'vendor' || /\.m?js$/.test(entry.name)))
      .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/'))
      .map((path) => path.slice(fileURLToPath(root).length)),
  );
  const assets = ['index.html', 'manifest.webmanifest', ...files.sort()];
  const hash = createHash('sha256');
  for (const asset of assets) {
    const content = readFileSync(new URL(asset, root));
    // Zeilenenden vereinheitlichen, damit der Hash auf Windows und in der CI gleich ist
    hash.update(asset).update(asset.endsWith('.png') ? content : content.toString().replaceAll('\r\n', '\n'));
  }
  const template = currentServiceWorker().replace(BLOCK, '');
  const version = hash.update(template).digest('hex').slice(0, 12);
  const list = ['./', ...assets].map((asset) => `  '${asset}',\n`).join('');
  return currentServiceWorker().replace(
    BLOCK,
    (_, open, close) => `${open}const VERSION = '${version}';\nconst ASSETS = [\n${list}];\n${close}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(swPath, expectedServiceWorker());
