import type { AnalysisResult, AnalysisStatus } from './analysis.js';
export interface BoxRecord {
  id: string; number: number; createdAt: string; photo: Blob; width: number; height: number;
  ownerId: string; syncedAt?: string;
  analysisStatus?: AnalysisStatus; analysis?: AnalysisResult | null; analysisError?: string | null;
}
export type NewRecord = Omit<BoxRecord, 'number' | 'ownerId' | 'syncedAt'> & { preferredNumber?: number };
export type SyncedRecord = Pick<BoxRecord, 'id' | 'number' | 'createdAt' | 'width' | 'height' | 'analysisStatus' | 'analysis' | 'analysisError'> & { syncedAt: string };
const DATABASE = 'caixa-photo-v1';
let connection: Promise<IDBDatabase> | undefined;
let activeOwner = '';
export const getOwner = () => activeOwner;
export const setOwner = (id: string) => { activeOwner = id; };

export function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2);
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
    tx.oncomplete = () => resolve((request.result as BoxRecord[]).sort((a, b) => b.number - a.number));
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function getBox(id: string, ownerId = activeOwner): Promise<BoxRecord | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', 'readonly');
    const request = tx.objectStore('records').get([ownerId, id]);
    tx.oncomplete = () => resolve(request.result as BoxRecord | undefined);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}
export async function addRecords(records: NewRecord[], ownerId = activeOwner): Promise<BoxRecord[]> {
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
        const record = records[index++];
        if (!record) { meta.put(next, `next:${ownerId}`); return; }
        const exists = boxes.getKey([ownerId, record.id]);
        exists.onsuccess = () => {
          if (exists.result !== undefined) { advance(); return; }
          const save = (number: number) => {
            const entry: BoxRecord = { id: record.id, number, ownerId, photo: record.photo, width: record.width, height: record.height, createdAt: record.createdAt, analysis: record.analysis };
            next = Math.max(next, number + 1);
            boxes.add(entry); saved.push(entry); advance();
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
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['records', 'meta'], 'readwrite');
    const boxes = tx.objectStore('records');
    const meta = tx.objectStore('meta');
    const existing = boxes.get([ownerId, record.id]);
    existing.onsuccess = () => {
      const local = existing.result as BoxRecord | undefined;
      if (!photo && !local) { tx.abort(); return; }
      const counter = meta.get(`next:${ownerId}`);
      counter.onsuccess = () => {
        let next = Math.max((counter.result as number | undefined) || 1, record.number + 1);
        const occupied = boxes.index('ownerNumber').get([ownerId, record.number]);
        occupied.onsuccess = () => {
          const other = occupied.result as BoxRecord | undefined;
          if (other && other.id !== record.id) {
            if (other.syncedAt) { tx.abort(); return; }
            // Pending offline numbers are provisional. Preserve both photos.
            boxes.put({ ...other, number: next++ });
          }
          boxes.put({ id: record.id, ownerId, number: record.number, createdAt: record.createdAt, width: record.width, height: record.height, syncedAt: record.syncedAt, photo: photo || local!.photo, analysisStatus: record.analysisStatus, analysis: record.analysis === undefined ? local?.analysis : record.analysis, analysisError: record.analysisError });
          meta.put(next, `next:${ownerId}`);
        };
      };
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Não foi possível conciliar as fichas.'));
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
