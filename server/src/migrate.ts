import type { Pool } from 'pg';
import { getMigrations } from 'better-auth/db/migration';
import type { Auth } from './auth.js';

export async function migrate(pool: Pool, auth: Auth) {
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(604262806)');
    const { runMigrations } = await getMigrations(auth.options);
    await runMigrations();
    await lock.query(`
      CREATE TABLE IF NOT EXISTS clients (
        id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
        next_number integer NOT NULL DEFAULT 1 CHECK (next_number > 0)
      );
      CREATE TABLE IF NOT EXISTS boxes (
        client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        id uuid NOT NULL,
        number integer NOT NULL CHECK (number > 0),
        captured_at timestamptz NOT NULL,
        object_key text NOT NULL UNIQUE,
        width integer NOT NULL CHECK (width BETWEEN 1 AND 1600),
        height integer NOT NULL CHECK (height BETWEEN 1 AND 1600),
        bytes integer NOT NULL CHECK (bytes > 0),
        version bigserial NOT NULL,
        synced_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (client_id, id),
        UNIQUE (client_id, number)
      );
      CREATE INDEX IF NOT EXISTS boxes_client_version ON boxes(client_id, version);
    `);
  } finally {
    await lock.query('SELECT pg_advisory_unlock(604262806)').catch(() => {});
    lock.release();
  }
}
