// Copy only known browser-facing files. Never publish the repository root.
import { cp, mkdir, readdir, rm, lstat } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'dist');
const rules = [
  ['src', file => extname(file) === '.js'],
  ['vendor/three', file => extname(file) === '.js' || file === 'LICENSE'],
  ['vendor/peerjs', file => file === 'peerjs.min.js' || file === 'LICENSE' || file === 'THIRD-PARTY-LICENSES.txt'],
  ['assets', file => /\.(?:png|jpe?g|webp|gif|svg|glb|gltf|bin|mp3|ogg|wav|woff2)$/i.test(file) || ['README.md', 'AUDIO-CREDITS.md'].includes(file)],
  ['data', file => extname(file) === '.json'],
];

async function copyTree(source, destination, allow) {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const src = join(source, entry.name);
    const dst = join(destination, entry.name);
    if (entry.isDirectory()) await copyTree(src, dst, allow);
    else if (entry.isFile() && allow(entry.name)) await cp(src, dst);
  }
}
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const file of ['index.html', 'robots.txt', 'sitemap.xml', 'LICENSE']) {
  const input = join(root, file);
  if (!(await lstat(input)).isFile()) throw Error('Expected a regular public file: ' + file);
  await cp(input, join(output, file));
}
for (const [folder, allow] of rules) await copyTree(join(root, folder), join(output, folder), allow);
console.log('Built isolated READRUSH public directory (dist/)');
