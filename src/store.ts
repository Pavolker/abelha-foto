export interface BoxRecord {
  id: string;
  number: number;
  createdAt: string;
  photo: Blob;
  width: number;
  height: number;
}
export type NewRecord = Omit<BoxRecord, 'number'> & { preferredNumber?: number };
const DATABASE = 'caixa-photo-v1';
let connection: Promise<IDBDatabase> | undefined;
export function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('boxes', { keyPath: 'id' }).createIndex('number', 'number', { unique: true });
      db.createObjectStore('meta');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Feche outras abas do aplicativo e tente novamente.'));
  });
  return connection;
}
export async function listBoxes(): Promise<BoxRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('boxes', 'readonly');
    const request = transaction.objectStore('boxes').getAll();
    transaction.oncomplete = () => resolve((request.result as BoxRecord[]).sort((a, b) => b.number - a.number));
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
// Counter and image are committed atomically, also across multiple open tabs.
export async function addRecords(records: NewRecord[]): Promise<BoxRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['boxes', 'meta'], 'readwrite');
    const boxes = transaction.objectStore('boxes');
    const meta = transaction.objectStore('meta');
    const saved: BoxRecord[] = [];
    const counterRequest = meta.get('next');
    counterRequest.onsuccess = () => {
      let next = (counterRequest.result as number | undefined) || 1;
      let index = 0;
      const advance = () => {
        const record = records[index++];
        if (!record) { meta.put(next, 'next'); return; }
        const exists = boxes.getKey(record.id);
        exists.onsuccess = () => {
          if (exists.result === undefined) {
            const { preferredNumber, ...data } = record;
            const save = (number: number) => {
              const entry: BoxRecord = { ...data, number };
              next = Math.max(next, number + 1);
              boxes.add(entry);
              saved.push(entry);
              advance();
            };
            if (preferredNumber && Number.isSafeInteger(preferredNumber) && preferredNumber > 0) {
              const occupied = boxes.index('number').getKey(preferredNumber);
              occupied.onsuccess = () => save(occupied.result === undefined ? preferredNumber : next);
            } else save(next);
          } else {
            advance();
          }
        };
      };
      advance();
    };
    transaction.oncomplete = () => resolve(saved);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('A gravação foi interrompida.'));
  });
}
