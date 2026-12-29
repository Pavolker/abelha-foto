import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
await cp('public', 'dist', { recursive: true });
const assets = [
  'index.html', 'styles.css', 'app.js', 'store.js', 'sync.js', 'sync-core.js', 'analysis.js', 'indicators.js', 'species.js', 'zones.js', 'meliponary-report.js',
  'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'territory-zones.jpg',
  'species/tetragona-clavipes.jpg', 'species/tetragonisca-angustula.jpg', 'species/leurotrigona-muelleri.jpg',
  'species/melipona-quadrifasciata.jpg', 'species/scaptotrigona-postica.jpg', 'species/plebeia-droryana.jpg',
  'species/scaptotrigona-bipunctata.jpg', 'species/melipona-flavolineata.jpg',
];
const hash = createHash('sha256');
for (const asset of assets) hash.update(await readFile(`dist/${asset}`));
const sw = (await readFile('public/sw.js', 'utf8'))
  .replace('__VERSION__', hash.digest('hex').slice(0, 12))
  .replace('__PRECACHE__', JSON.stringify(assets.map(asset => `./${asset}`)));
await writeFile('dist/sw.js', sw);
// Keep authentication on the PWA origin, so cookies work on mobile without
// third-party-cookie exceptions. API_ORIGIN is the public Railway URL.
{
  // Include the proxy in the published files too: upload-based deploys may
  // publish dist without processing redirect rules from netlify.toml.
  const api = new URL(process.env.API_ORIGIN || 'https://abelha-foto-api-production.up.railway.app');
  if (api.protocol !== 'https:' || api.username || api.password || api.pathname !== '/') throw new Error('API_ORIGIN deve ser uma origem HTTPS, sem caminho ou credenciais.');
  await writeFile('dist/_redirects', `/api/* ${api.origin}/api/:splat 200!\n`);
}
console.log('PWA compilada em dist/ (inclui os arquivos para uso offline).');
