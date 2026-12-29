import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AnalysisError, type PhotoAnalyzer, type AnalysisResult } from './analysis.js';
import type { PhotoStore } from './photos.js';

interface Job { client_id: string; id: string; object_key: string; analysis_attempts: number; analysis_token: string }
// All changes to a client's sync cursor use the same client-row lock as uploads.
// This prevents a later committed analysis update from being skipped by sync.
async function lockClient(tx: PoolClient, clientId: string) {
  await tx.query('SELECT id FROM clients WHERE id=$1 FOR UPDATE', [clientId]);
}
export class AnalysisQueue {
  constructor(private readonly pool: Pool, private readonly dailyLimit = 50) {}
  async claim(): Promise<Job | null> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      const candidate = await tx.query<Job>(`SELECT client_id,id FROM boxes
        WHERE deleted_at IS NULL AND ((analysis_status='queued' AND analysis_available_at<=now())
           OR (analysis_status='processing' AND analysis_available_at<=now()))
        ORDER BY analysis_available_at,captured_at LIMIT 1`);
      const next = candidate.rows[0];
      if (!next) { await tx.query('COMMIT'); return null; }
      await lockClient(tx, next.client_id);
      // Recheck after locking: another replica may have claimed the same row.
      const eligible = await tx.query<Job>(`SELECT * FROM boxes WHERE client_id=$1 AND id=$2
        AND deleted_at IS NULL AND analysis_status IN ('queued','processing') AND analysis_available_at<=now()`, [next.client_id, next.id]);
      if (!eligible.rows[0]) { await tx.query('COMMIT'); return null; }
      if (eligible.rows[0].analysis_attempts >= 3) {
        await tx.query(`UPDATE boxes SET analysis_status='failed',analysis_error='unavailable',analysis_token=NULL,
          version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now() WHERE client_id=$1 AND id=$2`, [next.client_id, next.id]);
        await tx.query('COMMIT'); return null;
      }
      const usage = await tx.query(`INSERT INTO analysis_usage(client_id,day,attempts) VALUES ($1,(now() AT TIME ZONE 'UTC')::date,1)
        ON CONFLICT(client_id,day) DO UPDATE SET attempts=analysis_usage.attempts+1
        WHERE analysis_usage.attempts<$2 RETURNING attempts`, [next.client_id, this.dailyLimit]);
      if (!usage.rowCount) {
        await tx.query(`UPDATE boxes SET analysis_status='queued',analysis_token=NULL,
          analysis_available_at=((now() AT TIME ZONE 'UTC')::date+1)::timestamp AT TIME ZONE 'UTC',
          version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now() WHERE client_id=$1 AND id=$2`, [next.client_id, next.id]);
        await tx.query('COMMIT'); return null;
      }
      const claimed = await tx.query<Job>(`UPDATE boxes SET analysis_status='processing',analysis_error=NULL,
        analysis_attempts=analysis_attempts+1,analysis_token=$3,analysis_available_at=now()+interval '3 minutes',
        version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id=$2 RETURNING *`, [next.client_id, next.id, randomUUID()]);
      await tx.query('COMMIT'); return claimed.rows[0];
    } catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; }
    finally { tx.release(); }
  }
  async finish(job: Job, result: AnalysisResult | null, error?: AnalysisError): Promise<boolean> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN'); await lockClient(tx, job.client_id);
      const retry = !result && error?.retryable && job.analysis_attempts < 3;
      const saved = await tx.query(`UPDATE boxes SET analysis_status=$4,analysis_result=COALESCE($5::jsonb,analysis_result),analysis_error=$6,
        analysis_token=NULL,analysis_available_at=now()+interval '1 minute',
        version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id=$2 AND analysis_token=$3 AND analysis_status='processing'`,
        [job.client_id, job.id, job.analysis_token, result ? 'completed' : retry ? 'queued' : 'failed', result ? JSON.stringify(result) : null, error?.code || null]);
      await tx.query('COMMIT'); return Boolean(saved.rowCount);
    } catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; }
    finally { tx.release(); }
  }
  async retry(clientId: string, id: string): Promise<boolean> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN'); await lockClient(tx, clientId);
      const changed = await tx.query(`UPDATE boxes SET analysis_status='queued',analysis_error=NULL,analysis_attempts=0,
        analysis_available_at=now(),analysis_token=NULL,version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id=$2 AND deleted_at IS NULL AND analysis_status='failed' RETURNING id`, [clientId, id]);
      await tx.query('COMMIT'); return Boolean(changed.rowCount);
    } catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; }
    finally { tx.release(); }
  }
  async upgradeIndicators(clientId: string): Promise<number> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN'); await lockClient(tx, clientId);
      // Existing observations remain visible while the requested rubric is
      // evaluated. A successful upgrade is never automatically repeated.
      const updated = await tx.query(`UPDATE boxes SET analysis_status='queued',analysis_error=NULL,analysis_attempts=0,analysis_rubric_requested=1,
        analysis_available_at=now(),analysis_token=NULL,version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id IN (SELECT id FROM boxes WHERE client_id=$1
          AND deleted_at IS NULL AND analysis_status IN ('completed','failed') AND analysis_result IS NOT NULL
          AND analysis_rubric_requested<1 AND (analysis_result->>'rubricVersion') IS DISTINCT FROM '1'
          ORDER BY number LIMIT 50)`, [clientId]);
      await tx.query('COMMIT'); return updated.rowCount || 0;
    } catch (error) { await tx.query('ROLLBACK').catch(() => {}); throw error; }
    finally { tx.release(); }
  }
}
export function startAnalysisWorker(queue: AnalysisQueue, photos: PhotoStore, analyzer: PhotoAnalyzer) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  async function tick() {
    let immediate = false;
    try {
      const job = await queue.claim();
      if (job) {
        immediate = true;
        try { await queue.finish(job, await analyzer.analyze(await photos.get(job.object_key))); }
        catch (error) { await queue.finish(job, null, error instanceof AnalysisError ? error : new AnalysisError('unavailable', true)); }
      }
    } catch { console.error('Análise de foto adiada; a ficha permanece salva.'); }
    if (!stopped) { timer = setTimeout(() => { void tick(); }, immediate ? 500 : 3000); timer.unref(); }
  }
  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}
