import type { Pool } from 'pg';
import type { PhotoStore } from './photos.js';
import { normalizeAnalysisResult, type AnalysisResult, type AnalysisStatus, type AnalysisErrorCode } from './analysis.js';

export class NumberConflictError extends Error {
  constructor() { super('Este número de caixa já está em uso.'); }
}
export interface CloudBox {
  id: string; number: number; createdAt: string; width: number; height: number;
  bytes: number; version: string; syncedAt: string;
  userNote?: string | null; speciesId?: string | null; zoneId?: string | null;
  boxOrigin?: string | null; boxCreatedDate?: string | null; divisionDate?: string | null;
  attackDate?: string | null; attackType?: string | null;
  honeyHarvestDate?: string | null; honeyQuantity?: string | null; moduleCount?: number | null;
  deletedAt?: string | null;
  analysisStatus: AnalysisStatus; analysis: AnalysisResult | null; analysisError: AnalysisErrorCode | null;
}
interface Row {
  id: string; number: number; captured_at: Date; width: number; height: number;
  bytes: number; version: string; synced_at: Date; object_key: string;
  user_note: string | null; species_id: string | null; zone_id: string | null;
  box_origin: string | null; box_created_date: string | null; division_date: string | null;
  attack_date: string | null; attack_type: string | null;
  honey_harvest_date: string | null; honey_quantity: string | null; module_count: number | null;
  deleted_at: Date | null;
  analysis_status: AnalysisStatus; analysis_result: AnalysisResult | null; analysis_error: AnalysisErrorCode | null;
}
const serialize = (row: Row): CloudBox => ({
  id: row.id, number: row.number, createdAt: row.captured_at.toISOString(), width: row.width, height: row.height,
  bytes: row.bytes, version: row.version, syncedAt: row.synced_at.toISOString(),
  userNote: row.user_note, speciesId: row.species_id, zoneId: row.zone_id,
  boxOrigin: row.box_origin, boxCreatedDate: row.box_created_date, divisionDate: row.division_date,
  attackDate: row.attack_date, attackType: row.attack_type,
  honeyHarvestDate: row.honey_harvest_date, honeyQuantity: row.honey_quantity, moduleCount: row.module_count,
  deletedAt: row.deleted_at ? row.deleted_at.toISOString() : null,
  analysisStatus: row.analysis_status,
  analysis: row.analysis_result ? normalizeAnalysisResult(structuredClone(row.analysis_result)) : null,
  analysisError: row.analysis_error,
});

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
    const result = await this.pool.query<{ object_key: string }>('SELECT object_key FROM boxes WHERE client_id=$1 AND id=$2 AND deleted_at IS NULL', [clientId, id]);
    if (!result.rows[0]) return null;
    return this.photos.get(result.rows[0].object_key);
  }
  async update(clientId: string, id: string, input: {
    number?: number; userNote?: string | null; speciesId?: string | null; zoneId?: string | null;
    boxOrigin?: string | null; boxCreatedDate?: string | null; divisionDate?: string | null;
    attackDate?: string | null; attackType?: string | null;
    honeyHarvestDate?: string | null; honeyQuantity?: string | null; moduleCount?: number | null;
  }): Promise<CloudBox | null> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT id FROM clients WHERE id=$1 FOR UPDATE', [clientId]);
      const current = await tx.query<Row>('SELECT * FROM boxes WHERE client_id=$1 AND id=$2 AND deleted_at IS NULL', [clientId, id]);
      if (!current.rows[0]) { await tx.query('COMMIT'); return null; }
      const row = current.rows[0];
      const nextNumber = input.number ?? row.number;
      if (nextNumber !== row.number) {
        const occupied = await tx.query('SELECT 1 FROM boxes WHERE client_id=$1 AND number=$2 AND id<>$3', [clientId, nextNumber, id]);
        if (occupied.rowCount) throw new NumberConflictError();
        await tx.query('UPDATE clients SET next_number=GREATEST(next_number,$2) WHERE id=$1', [clientId, nextNumber + 1]);
      }
      const pick = <T>(incoming: T | undefined, existing: T) => incoming === undefined ? existing : incoming;
      const updated = await tx.query<Row>(
        `UPDATE boxes SET number=$3,user_note=$4,species_id=$5,zone_id=$6,box_origin=$7,box_created_date=$8,
          division_date=$9,attack_date=$10,attack_type=$11,honey_harvest_date=$12,honey_quantity=$13,module_count=$14,
          version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id=$2 RETURNING *`,
        [
          clientId, id, nextNumber,
          pick(input.userNote, row.user_note),
          pick(input.speciesId, row.species_id),
          pick(input.zoneId, row.zone_id),
          pick(input.boxOrigin, row.box_origin),
          pick(input.boxCreatedDate, row.box_created_date),
          pick(input.divisionDate, row.division_date),
          pick(input.attackDate, row.attack_date),
          pick(input.attackType, row.attack_type),
          pick(input.honeyHarvestDate, row.honey_harvest_date),
          pick(input.honeyQuantity, row.honey_quantity),
          pick(input.moduleCount, row.module_count),
        ],
      );
      await tx.query('COMMIT');
      return serialize(updated.rows[0]);
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { tx.release(); }
  }
  async delete(clientId: string, id: string): Promise<boolean> {
    const tx = await this.pool.connect();
    let objectKey: string | null = null;
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT id FROM clients WHERE id=$1 FOR UPDATE', [clientId]);
      const current = await tx.query<{ object_key: string; deleted_at: Date | null }>('SELECT object_key,deleted_at FROM boxes WHERE client_id=$1 AND id=$2', [clientId, id]);
      if (!current.rows[0]) { await tx.query('COMMIT'); return false; }
      if (current.rows[0].deleted_at) { await tx.query('COMMIT'); return true; }
      objectKey = current.rows[0].object_key;
      await tx.query(`UPDATE boxes SET deleted_at=now(),analysis_token=NULL,version=nextval(pg_get_serial_sequence('boxes','version')),synced_at=now()
        WHERE client_id=$1 AND id=$2`, [clientId, id]);
      await tx.query('COMMIT');
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { tx.release(); }
    if (objectKey && this.photos.delete) {
      await this.photos.delete(objectKey).catch(() => {});
    }
    return true;
  }
}
