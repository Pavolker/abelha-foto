import type { Pool } from 'pg';
import type { PhotoStore } from './photos.js';
import { normalizeAnalysisResult, type AnalysisResult, type AnalysisStatus, type AnalysisErrorCode } from './analysis.js';

export interface CloudBox {
  id: string; number: number; createdAt: string; width: number; height: number;
  bytes: number; version: string; syncedAt: string;
  analysisStatus: AnalysisStatus; analysis: AnalysisResult | null; analysisError: AnalysisErrorCode | null;
}
interface Row {
  id: string; number: number; captured_at: Date; width: number; height: number;
  bytes: number; version: string; synced_at: Date; object_key: string;
  analysis_status: AnalysisStatus; analysis_result: AnalysisResult | null; analysis_error: AnalysisErrorCode | null;
}
const serialize = (row: Row): CloudBox => ({ id: row.id, number: row.number, createdAt: row.captured_at.toISOString(), width: row.width, height: row.height, bytes: row.bytes, version: row.version, syncedAt: row.synced_at.toISOString(), analysisStatus: row.analysis_status, analysis: row.analysis_result ? normalizeAnalysisResult(structuredClone(row.analysis_result)) : null, analysisError: row.analysis_error });

export class BoxRepository {
  constructor(private readonly pool: Pool, private readonly photos: PhotoStore) {}
  async save(clientId: string, input: { id: string; createdAt: string; preferredNumber?: number; photo: Buffer; width: number; height: number }): Promise<CloudBox> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('INSERT INTO clients(id) VALUES ($1) ON CONFLICT DO NOTHING', [clientId]);
      const counter = await tx.query<{ next_number: number }>('SELECT next_number FROM clients WHERE id=$1 FOR UPDATE', [clientId]);
      const existing = await tx.query<Row>('SELECT * FROM boxes WHERE client_id=$1 AND id=$2', [clientId, input.id]);
      if (existing.rows[0]) { await tx.query('COMMIT'); return serialize(existing.rows[0]); }
      const next = counter.rows[0].next_number;
      let number = next;
      if (input.preferredNumber) {
        const occupied = await tx.query('SELECT 1 FROM boxes WHERE client_id=$1 AND number=$2', [clientId, input.preferredNumber]);
        if (!occupied.rowCount) number = input.preferredNumber;
      }
      if (Math.max(next, number + 1) >= 2_000_000_000) throw new Error('Limite de numeração atingido.');
      const objectKey = `clients/${clientId}/boxes/${input.id}.jpg`;
      // Metadata becomes visible only after S3 confirms the complete photo.
      // Retrying the same UUID is idempotent even after a lost response.
      await this.photos.put(objectKey, input.photo);
      const inserted = await tx.query<Row>(`INSERT INTO boxes(client_id,id,number,captured_at,object_key,width,height,bytes)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [clientId, input.id, number, input.createdAt, objectKey, input.width, input.height, input.photo.length]);
      await tx.query('UPDATE clients SET next_number=$2 WHERE id=$1', [clientId, Math.max(next, number + 1)]);
      await tx.query('COMMIT');
      return serialize(inserted.rows[0]);
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      // No automatic object deletion: a dropped COMMIT response may have
      // committed successfully. A retry reconciles the deterministic key.
      throw error;
    } finally { tx.release(); }
  }
  async list(clientId: string, cursor: string) {
    const result = await this.pool.query<Row>('SELECT * FROM boxes WHERE client_id=$1 AND version>$2::bigint ORDER BY version ASC LIMIT 101', [clientId, cursor]);
    const rows = result.rows.slice(0, 100);
    return { boxes: rows.map(serialize), cursor: rows.at(-1)?.version || cursor, hasMore: result.rows.length > 100 };
  }
  async photo(clientId: string, id: string): Promise<Buffer | null> {
    const result = await this.pool.query<{ object_key: string }>('SELECT object_key FROM boxes WHERE client_id=$1 AND id=$2', [clientId, id]);
    if (!result.rows[0]) return null;
    return this.photos.get(result.rows[0].object_key);
  }
}
