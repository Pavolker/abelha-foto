import { clearDirty, clearPendingDelete, getBox, getMeta, getPendingDeletes, listBoxes, mergeSynced, removeSyncedRecord, replacePhoto, setMeta, type BoxRecord, type SyncedRecord } from './store.js';
import { isAnalysisResult } from './analysis.js';

export interface CloudBox extends SyncedRecord { version: string; bytes: number }
export interface CloudPage { boxes: CloudBox[]; cursor: string; hasMore: boolean }
export interface SyncTransport {
  upload(record: BoxRecord): Promise<CloudBox>;
  update?(record: BoxRecord): Promise<CloudBox>;
  remove?(id: string): Promise<void>;
  list(cursor: string): Promise<CloudPage>;
  photo(id: string): Promise<Blob>;
  upgradeIndicators?(): Promise<void>;
}
export async function recoverSyncedPhoto(ownerId: string, id: string, transport: Pick<SyncTransport, 'photo'>) {
  const local = await getBox(id, ownerId);
  if (!ownerId || !local?.syncedAt) throw new Error('Esta foto ainda não está na conta.');
  const photo = await transport.photo(id);
  await replacePhoto(id, photo, ownerId);
}
export async function prepareAnalysisSync(ownerId: string) {
  if (!ownerId || await getMeta<number>(`analysisSchema:${ownerId}`) === 1) return;
  // Existing local records predate the visual fields. Pull their metadata
  // once even when their photo receipts already advanced the old cursor.
  await setMeta(`cursor:${ownerId}`, '0');
  await setMeta(`analysisSchema:${ownerId}`, 1);
}
export function isCloudBox(value: unknown): value is CloudBox {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(record.id)
    && typeof record.number === 'number' && Number.isSafeInteger(record.number) && record.number > 0
    && typeof record.width === 'number' && record.width > 0 && record.width <= 1600
    && typeof record.height === 'number' && record.height > 0 && record.height <= 1600
    && typeof record.createdAt === 'string' && Number.isFinite(Date.parse(record.createdAt))
    && typeof record.syncedAt === 'string' && Number.isFinite(Date.parse(record.syncedAt))
    && typeof record.version === 'string' && /^\d{1,18}$/.test(record.version)
    && (record.userNote === undefined || record.userNote === null || typeof record.userNote === 'string')
    && (record.speciesId === undefined || record.speciesId === null || typeof record.speciesId === 'string')
    && (record.zoneId === undefined || record.zoneId === null || typeof record.zoneId === 'string')
    && (record.deletedAt === undefined || record.deletedAt === null || (typeof record.deletedAt === 'string' && Number.isFinite(Date.parse(record.deletedAt))))
    && (record.analysisStatus === undefined || ['queued','processing','completed','failed'].includes(String(record.analysisStatus)))
    && (record.analysis == null || isAnalysisResult(record.analysis));
}
export async function synchronize(ownerId: string, transport: SyncTransport, changed: () => void = () => {}) {
  if (!ownerId) throw new Error('Entre na sua conta.');
  if (transport.remove) {
    for (const id of await getPendingDeletes(ownerId)) {
      await transport.remove(id);
      await clearPendingDelete(id, ownerId);
    }
  }
  const allLocal = await listBoxes(ownerId);
  const pending = allLocal.filter(record => !record.syncedAt).reverse();
  for (const entry of pending) {
    const current = await getBox(entry.id, ownerId);
    if (!current || current.syncedAt) continue;
    let receipt = await transport.upload(current);
    if (!isCloudBox(receipt) || receipt.id !== entry.id) throw new Error('Resposta de sincronização inválida.');
    if (
      (current.userNote || current.speciesId || current.zoneId || current.boxOrigin || current.boxCreatedDate || current.divisionDate || current.attackDate || current.attackType || current.honeyHarvestDate || current.honeyQuantity || current.moduleCount != null)
      && transport.update
    ) {
      receipt = await transport.update(current);
      if (!isCloudBox(receipt) || receipt.id !== entry.id) throw new Error('Resposta de sincronização inválida.');
    }
    await mergeSynced(receipt, undefined, ownerId);
    changed();
  }
  if (transport.update) {
    const dirty = allLocal.filter(record => record.syncedAt && record.dirty);
    for (const entry of dirty) {
      const current = await getBox(entry.id, ownerId);
      if (!current || !current.syncedAt || !current.dirty) continue;
      const updated = await transport.update(current);
      if (!isCloudBox(updated) || updated.id !== entry.id) throw new Error('Resposta de atualização inválida.');
      await clearDirty(entry.id, updated, ownerId);
      changed();
    }
  }
  if (transport.upgradeIndicators) await transport.upgradeIndicators();
  let cursor = await getMeta<string>(`cursor:${ownerId}`) || '0';
  for (;;) {
    const page = await transport.list(cursor);
    if (!Array.isArray(page.boxes) || typeof page.hasMore !== 'boolean' || typeof page.cursor !== 'string' || !/^\d{1,18}$/.test(page.cursor) || page.boxes.length > 100 || (page.hasMore && page.cursor === cursor)) throw new Error('Lista de sincronização inválida.');
    for (const record of page.boxes) {
      if (!isCloudBox(record)) throw new Error('Ficha recebida inválida.');
      if (record.deletedAt) {
        await removeSyncedRecord(record.id, ownerId);
        changed();
        continue;
      }
      const local = await getBox(record.id, ownerId);
      const photo = local ? undefined : await transport.photo(record.id);
      if (photo && (photo.size === 0 || photo.size > 5 * 1024 * 1024 || photo.type !== 'image/jpeg')) throw new Error('Foto recebida inválida.');
      await mergeSynced(record, photo, ownerId);
      changed();
    }
    // Advance only after every photo in the page is committed locally. A
    // failed download repeats the page safely rather than skipping a photo.
    cursor = page.cursor;
    await setMeta(`cursor:${ownerId}`, cursor);
    if (!page.hasMore) break;
  }
}
