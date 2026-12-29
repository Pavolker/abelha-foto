import type { AnalysisResult, AnalysisStatus } from './analysis.js';
export interface ManagementFields {
  userNote?: string | null;
  speciesId?: string | null;
  zoneId?: string | null;
  boxOrigin?: string | null;
  boxCreatedDate?: string | null;
  divisionDate?: string | null;
  attackDate?: string | null;
  attackType?: string | null;
  honeyHarvestDate?: string | null;
  honeyQuantity?: string | null;
  moduleCount?: number | null;
}
export interface BoxRecord extends ManagementFields {
  id: string; number: number; createdAt: string; photo: Blob; width: number; height: number;
  ownerId: string; syncedAt?: string; dirty?: boolean;
  analysisStatus?: AnalysisStatus; analysis?: AnalysisResult | null; analysisError?: string | null;
}
export type NewRecord = Omit<BoxRecord, 'number' | 'ownerId' | 'syncedAt'> & { preferredNumber?: number };
export type SyncedRecord = Pick<BoxRecord, 'id' | 'number' | 'createdAt' | 'width' | 'height' | keyof ManagementFields | 'analysisStatus' | 'analysis' | 'analysisError'> & { syncedAt: string; deletedAt?: string | null };
const pickManagement = (source: ManagementFields): ManagementFields => ({
  userNote: source.userNote ?? null,
  speciesId: source.speciesId ?? null,
  zoneId: source.zoneId ?? null,
  boxOrigin: source.boxOrigin ?? null,
  boxCreatedDate: source.boxCreatedDate ?? null,
  divisionDate: source.divisionDate ?? null,
  attackDate: source.attackDate ?? null,
  attackType: source.attackType ?? null,
  honeyHarvestDate: source.honeyHarvestDate ?? null,
  honeyQuantity: source.honeyQuantity ?? null,
  moduleCount: source.moduleCount ?? null,
});
type StoredRecord = Omit<BoxRecord, 'photo'> & { photo?: Blob; photoBytes?: ArrayBuffer; photoType?: string };
function fromStored(raw: StoredRecord): BoxRecord {
  const { photoBytes, photoType, photo, ...metadata } = raw;
  return { ...metadata, photo: photoBytes ? new Blob([photoBytes], { type: photoType || 'image/jpeg' }) : photo || new Blob([], { type: 'image/jpeg' }) };
}
const DATABASE = 'caixa-photo-v1';
let connection: Promise<IDBDatabase> | undefined;
let activeOwner = '';
export const getOwner = () => activeOwner;
export const setOwner = (id: string) => { activeOwner = id; };

export function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    // v3 stores photo bytes rather than reusing IndexedDB-backed Blob handles.
    // Existing v1/v2 photos remain readable and migrate on their next write.
    const request = indexedDB.open(DATABASE, 3);
    request.onupgradeneeded = event => {
      const db = request.result;
      const tx = request.transaction!;
      if (event.oldVersion < 1) {
        db.createObjectStore('boxes', { keyPath: 'id' }).createIndex('number', 'number', { unique: true });
        db.createObjectStore('meta');
      }
      if (event.oldVersion < 2) {
        const records = db.createObjectStore('records', { keyPath: ['ownerId', 'id'] });
        records.createIndex('owner', 'ownerId');
        records.createIndex('ownerNumber', ['ownerId', 'number'], { unique: true });
        // Preserve v1 photos in the same upgrade transaction. The legacy store
        // remains untouched; only the new account-scoped store is used by v2.
        const legacy = tx.objectStore('boxes').getAll();
        legacy.onsuccess = () => {
          let next = 1;
          for (const raw of legacy.result as Omit<BoxRecord, 'ownerId'>[]) {
            records.put({ ...raw, ownerId: '' });
            next = Math.max(next, raw.number + 1);
          }
          tx.objectStore('meta').put(next, 'next:');
        };
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); connection = undefined; };
      resolve(request.result);
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
    request.onblocked = () => { connection = undefined; reject(new Error('Feche outras abas do aplicativo e tente novamente.')); };
  });
  return connection;
}
export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const request = tx.objectStore('meta').get(key);
    tx.oncomplete = () => resolve(request.result as T | undefined);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function listBoxes(ownerId = activeOwner): Promise<BoxRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const request = tx.objectStore('records').index('owner').getAll(ownerId);
    tx.oncomplete = () => resolve((request.result as StoredRecord[]).map(fromStored).sort((a, b) => b.number - a.number));
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function getBox(id: string, ownerId = activeOwner): Promise<BoxRecord | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const request = tx.objectStore('records').get([ownerId, id]);
    tx.oncomplete = () => resolve(request.result ? fromStored(request.result as StoredRecord) : undefined);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function addRecords(records: NewRecord[], ownerId = activeOwner): Promise<BoxRecord[]> {
  // Read Blob bytes before opening the IDB transaction: awaiting inside it
  // can close the transaction early in Safari.
  const photos = await Promise.all(records.map(async record => ({ bytes: await record.photo.arrayBuffer(), type: record.photo.type })));
  if (photos.some(photo => photo.bytes.byteLength === 0)) throw new Error('A foto está vazia.');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const boxes = tx.objectStore('records');
    const meta = tx.objectStore('meta');
    const saved: BoxRecord[] = [];
    const counterRequest = meta.get(`next:${ownerId}`);
    counterRequest.onsuccess = () => {
      let next = (counterRequest.result as number | undefined) || 1;
      let index = 0;
      const advance = () => {
        const photo = photos[index];
        const record = records[index++];
        if (!record) { meta.put(next, `next:${ownerId}`); return; }
        const exists = boxes.getKey([ownerId, record.id]);
        exists.onsuccess = () => {
          if (exists.result !== undefined) { advance(); return; }
          const save = (number: number) => {
            const entry: BoxRecord = { id: record.id, number, ownerId, photo: record.photo, width: record.width, height: record.height, createdAt: record.createdAt, ...pickManagement(record), analysis: record.analysis };
            next = Math.max(next, number + 1);
            const { photo: _photo, ...metadata } = entry;
            boxes.add({ ...metadata, photoBytes: photo.bytes, photoType: photo.type }); saved.push(entry); advance();
          };
          if (record.preferredNumber && Number.isSafeInteger(record.preferredNumber) && record.preferredNumber > 0) {
            const occupied = boxes.index('ownerNumber').getKey([ownerId, record.preferredNumber]);
            occupied.onsuccess = () => save(occupied.result === undefined ? record.preferredNumber! : next);
          } else save(next);
        };
      };
      advance();
    };
    tx.oncomplete = () => resolve(saved);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('A gravação foi interrompida.'));
  });
}
export async function mergeSynced(record: SyncedRecord, photo: Blob | undefined, ownerId = activeOwner): Promise<void> {
  if (!ownerId) throw new Error('Uma ficha sincronizada precisa de uma conta.');
  const source = photo || (await getBox(record.id, ownerId))?.photo;
  let photoBytes: ArrayBuffer | undefined;
  try { photoBytes = await source?.arrayBuffer(); }
  catch (error) { if (photo) throw error; }
  if (photo && !photoBytes?.byteLength) throw new Error('A foto recebida está vazia.');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const boxes = tx.objectStore('records');
    const meta = tx.objectStore('meta');
    const existing = boxes.get([ownerId, record.id]);
    existing.onsuccess = () => {
      const local = existing.result as StoredRecord | undefined;
      if (!photo && !local) { tx.abort(); return; }
      const counter = meta.get(`next:${ownerId}`);
      counter.onsuccess = () => {
        let next = Math.max((counter.result as number | undefined) || 1, record.number + 1);
        const occupied = boxes.index('ownerNumber').get([ownerId, record.number]);
        occupied.onsuccess = () => {
          const other = occupied.result as StoredRecord | undefined;
          if (other && other.id !== record.id) {
            if (other.syncedAt) { tx.abort(); return; }
            // Pending offline numbers are provisional. Preserve both photos.
            boxes.put({ ...other, number: next++ });
          }
          const bytes = photo ? photoBytes : local?.photoBytes || photoBytes;
          const keepLocalEdits = Boolean(local?.dirty);
          boxes.put({ id: record.id, ownerId, number: keepLocalEdits ? local!.number : record.number, createdAt: record.createdAt, width: record.width, height: record.height, syncedAt: record.syncedAt,
            ...pickManagement(keepLocalEdits ? local! : record),
            dirty: keepLocalEdits ? true : undefined,
            ...(bytes?.byteLength ? { photoBytes: bytes, photoType: source?.type || local?.photoType || 'image/jpeg' } : { photo: local?.photo }),
            analysisStatus: record.analysisStatus, analysis: record.analysis === undefined ? local?.analysis : record.analysis, analysisError: record.analysisError });
          meta.put(next, `next:${ownerId}`);
        };
      };
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Não foi possível conciliar as fichas.'));
  });
}
export async function replacePhoto(id: string, photo: Blob, ownerId: string): Promise<void> {
  if (!ownerId) throw new Error('Entre na sua conta para recuperar a foto.');
  const bytes = await photo.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 5 * 1024 * 1024 || photo.type !== 'image/jpeg') throw new Error('Foto recebida inválida.');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite');
    const store = tx.objectStore('records');
    const request = store.get([ownerId, id]);
    request.onsuccess = () => {
      const current = request.result as StoredRecord | undefined;
      if (!current?.syncedAt) { tx.abort(); return; }
      const { photo: _legacyPhoto, ...metadata } = current;
      store.put({ ...metadata, photoBytes: bytes, photoType: photo.type });
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Ficha não encontrada na conta.'));
  });
}
export type BoxUpdatePatch = ManagementFields & { number?: number };
const trimStr = (v: string | null | undefined, max: number) => v === undefined ? undefined : (v?.trim().slice(0, max) || null);
const normDate = (v: string | null | undefined) => v === undefined ? undefined : (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
export async function updateRecord(id: string, patch: BoxUpdatePatch, ownerId = activeOwner): Promise<BoxRecord> {
  if (patch.number !== undefined && (!Number.isSafeInteger(patch.number) || patch.number <= 0 || patch.number > 1_000_000_000)) {
    throw new Error('Informe um número de caixa válido.');
  }
  if (patch.moduleCount !== undefined && patch.moduleCount !== null && (!Number.isSafeInteger(patch.moduleCount) || patch.moduleCount < 1 || patch.moduleCount > 50)) {
    throw new Error('Informe um número de módulos entre 1 e 50.');
  }
  const db = await openDatabase();
  let updated: StoredRecord | undefined;
  let failure: Error | undefined;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const boxes = tx.objectStore('records');
    const meta = tx.objectStore('meta');
    const req = boxes.get([ownerId, id]);
    req.onsuccess = () => {
      const current = req.result as StoredRecord | undefined;
      if (!current) { failure = new Error('Ficha não encontrada.'); tx.abort(); return; }
      const nextNumber = patch.number ?? current.number;
      const applyUpdate = () => {
        const pick = <T>(next: T | undefined, prev: T | null | undefined) => next === undefined ? (prev ?? null) : next;
        updated = {
          ...current,
          number: nextNumber,
          userNote: pick(trimStr(patch.userNote, 500), current.userNote),
          speciesId: pick(patch.speciesId === undefined ? undefined : (patch.speciesId || null), current.speciesId),
          zoneId: pick(patch.zoneId === undefined ? undefined : (patch.zoneId || null), current.zoneId),
          boxOrigin: pick(trimStr(patch.boxOrigin, 120), current.boxOrigin),
          boxCreatedDate: pick(normDate(patch.boxCreatedDate), current.boxCreatedDate),
          divisionDate: pick(normDate(patch.divisionDate), current.divisionDate),
          attackDate: pick(normDate(patch.attackDate), current.attackDate),
          attackType: pick(trimStr(patch.attackType, 120), current.attackType),
          honeyHarvestDate: pick(normDate(patch.honeyHarvestDate), current.honeyHarvestDate),
          honeyQuantity: pick(trimStr(patch.honeyQuantity, 80), current.honeyQuantity),
          moduleCount: pick(patch.moduleCount, current.moduleCount),
          dirty: current.syncedAt ? true : current.dirty,
        };
        boxes.put(updated);
      };
      if (nextNumber !== current.number) {
        const occupied = boxes.index('ownerNumber').getKey([ownerId, nextNumber]);
        occupied.onsuccess = () => {
          if (occupied.result !== undefined) {
            failure = new Error('Este número de caixa já está em uso.');
            tx.abort();
            return;
          }
          const counter = meta.get(`next:${ownerId}`);
          counter.onsuccess = () => {
            const next = Math.max((counter.result as number | undefined) || 1, nextNumber + 1);
            meta.put(next, `next:${ownerId}`);
            applyUpdate();
          };
        };
      } else {
        applyUpdate();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(failure || tx.error || new Error('Não foi possível atualizar a ficha.'));
  });
  return fromStored(updated!);
}
export async function clearDirty(id: string, serverRecord: SyncedRecord, ownerId = activeOwner): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite');
    const store = tx.objectStore('records');
    const req = store.get([ownerId, id]);
    req.onsuccess = () => {
      const current = req.result as StoredRecord | undefined;
      if (!current) return;
      const next = { ...current, number: serverRecord.number, ...pickManagement(serverRecord), syncedAt: serverRecord.syncedAt };
      delete next.dirty;
      store.put(next);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function deleteRecord(id: string, ownerId = activeOwner): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const store = tx.objectStore('records');
    const meta = tx.objectStore('meta');
    const req = store.get([ownerId, id]);
    req.onsuccess = () => {
      const current = req.result as StoredRecord | undefined;
      if (!current) return;
      store.delete([ownerId, id]);
      if (current.syncedAt && ownerId) {
        const listReq = meta.get(`pendingDeletes:${ownerId}`);
        listReq.onsuccess = () => {
          const list = Array.isArray(listReq.result) ? (listReq.result as string[]) : [];
          if (!list.includes(id)) meta.put([...list, id], `pendingDeletes:${ownerId}`);
        };
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Não foi possível excluir a ficha.'));
  });
}
export async function removeSyncedRecord(id: string, ownerId = activeOwner): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite');
    tx.objectStore('records').delete([ownerId, id]);
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function getPendingDeletes(ownerId = activeOwner): Promise<string[]> {
  return (await getMeta<string[]>(`pendingDeletes:${ownerId}`)) || [];
}
export async function clearPendingDelete(id: string, ownerId = activeOwner): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    const meta = tx.objectStore('meta');
    const req = meta.get(`pendingDeletes:${ownerId}`);
    req.onsuccess = () => {
      const list = Array.isArray(req.result) ? (req.result as string[]) : [];
      meta.put(list.filter(item => item !== id), `pendingDeletes:${ownerId}`);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function claimGuestRecords(ownerId: string): Promise<number> {
  if (!ownerId) throw new Error('Entre em uma conta antes de enviar fichas.');
  const guest = await listBoxes('');
  // Copy first. A crash leaves safe copies; retries deduplicate by UUID.
  await addRecords(guest.map(record => ({ ...record, preferredNumber: record.number })), ownerId);
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('records', 'readwrite');
    for (const record of guest) tx.objectStore('records').delete(['', record.id]);
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  return guest.length;
}
