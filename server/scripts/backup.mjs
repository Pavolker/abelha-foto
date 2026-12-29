import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { loadConfig } from '../dist/config.js';
import { S3Photos } from '../dist/photos.js';

const config = loadConfig();
const pool = new Pool({ connectionString: config.DATABASE_URL, max: 4 });
const photos = new S3Photos(config);
const stamp = new Date().toISOString().replaceAll(':', '-').slice(0, 19);
const outDir = path.resolve(process.argv[2] || `backups/abelha-foto-${stamp}`);
const photosDir = path.join(outDir, 'photos');

try {
  await mkdir(photosDir, { recursive: true });
  const clients = await pool.query('SELECT id, next_number FROM clients ORDER BY id');
  const boxes = await pool.query(
    `SELECT client_id, id, number, captured_at, object_key, width, height, bytes, version, synced_at,
            user_note, deleted_at, analysis_status, analysis_result, analysis_error
     FROM boxes ORDER BY client_id, number`,
  );

  let downloaded = 0;
  for (const row of boxes.rows) {
    if (row.deleted_at) continue;
    const data = await photos.get(row.object_key);
    const target = path.join(photosDir, `${row.client_id}_${row.id}.jpg`);
    await writeFile(target, data);
    downloaded++;
  }

  await writeFile(
    path.join(outDir, 'metadata.json'),
    JSON.stringify({ exportedAt: new Date().toISOString(), clients: clients.rows, boxes: boxes.rows }, null, 2),
  );
  console.log(`Backup concluído em ${outDir} (${boxes.rows.length} fichas, ${downloaded} fotos).`);
} finally {
  await pool.end();
}
