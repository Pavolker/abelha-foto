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
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_status text NOT NULL DEFAULT 'queued';
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_result jsonb;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_error text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_attempts integer NOT NULL DEFAULT 0;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_token uuid;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_available_at timestamptz NOT NULL DEFAULT now();
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS analysis_rubric_requested integer NOT NULL DEFAULT 0;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS user_note text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS species_id text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS zone_id text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS box_origin text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS box_created_date text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS division_date text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS attack_date text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS attack_type text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS honey_harvest_date text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS honey_quantity text;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS module_count integer;
      ALTER TABLE boxes ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
      CREATE INDEX IF NOT EXISTS boxes_analysis_queue ON boxes(analysis_available_at) WHERE analysis_status IN ('queued','processing') AND deleted_at IS NULL;
      CREATE TABLE IF NOT EXISTS analysis_usage (
        client_id text NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        day date NOT NULL, attempts integer NOT NULL DEFAULT 0,
        PRIMARY KEY(client_id,day)
      );
    `);
  } finally {
    await lock.query('SELECT pg_advisory_unlock(604262806)').catch(() => {});
    lock.release();
  }
}
