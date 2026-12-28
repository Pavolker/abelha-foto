import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await cp('public', 'dist', { recursive: true });
const assets = ['index.html', 'styles.css', 'app.js', 'store.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const hash = createHash('sha256');
for (const asset of assets) hash.update(await readFile(`dist/${asset}`));
const sw = (await readFile('public/sw.js', 'utf8'))
  .replace('__VERSION__', hash.digest('hex').slice(0, 12))
  .replace('__PRECACHE__', JSON.stringify(assets.map(asset => `./${asset}`)));
await writeFile('dist/sw.js', sw);
console.log('PWA compilada em dist/ (inclui os arquivos para uso offline).');
