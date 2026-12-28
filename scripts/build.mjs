import { cp, readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await cp('public', 'dist', { recursive: true });
const assets = ['index.html', 'styles.css', 'app.js', 'store.js', 'sync.js', 'sync-core.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const hash = createHash('sha256');
for (const asset of assets) hash.update(await readFile(`dist/${asset}`));
const sw = (await readFile('public/sw.js', 'utf8'))
  .replace('__VERSION__', hash.digest('hex').slice(0, 12))
  .replace('__PRECACHE__', JSON.stringify(assets.map(asset => `./${asset}`)));
await writeFile('dist/sw.js', sw);
// Keep authentication on the PWA origin, so cookies work on mobile without
// third-party-cookie exceptions. API_ORIGIN is the public Railway URL.
if (process.env.API_ORIGIN) {
  const api = new URL(process.env.API_ORIGIN);
  if (api.protocol !== 'https:' || api.username || api.password || api.pathname !== '/') throw new Error('API_ORIGIN deve ser uma origem HTTPS, sem caminho ou credenciais.');
  await writeFile('dist/_redirects', `/api/* ${api.origin}/api/:splat 200!\n`);
} else await rm('dist/_redirects', { force: true });
console.log('PWA compilada em dist/ (inclui os arquivos para uso offline).');
