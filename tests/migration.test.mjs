import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Atualização preserva as quatro fichas v1 e as vincula somente à conta escolhida', async () => {
  const original = Array.from({ length: 4 }, (_, i) => ({ id: crypto.randomUUID(), number: i + 1, createdAt: new Date().toISOString(), photo: new Blob([`foto-${i + 1}`], { type: 'image/jpeg' }), width: 100, height: 100 }));
  await new Promise((resolve, reject) => {
    const request = indexedDB.open('caixa-photo-v1', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const boxes = db.createObjectStore('boxes', { keyPath: 'id' });
      boxes.createIndex('number', 'number', { unique: true });
      db.createObjectStore('meta').put(5, 'next');
      for (const record of original) boxes.put(record);
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
  const { listBoxes, claimGuestRecords, addRecords } = await import('../dist/store.js');
  const migrated = await listBoxes('');
  assert.equal(migrated.length, 4);
  assert.equal(await migrated[0].photo.text(), 'foto-4');
  assert.equal((await listBoxes('cliente-a')).length, 0);
  assert.equal(await claimGuestRecords('cliente-a'), 4);
  assert.equal((await listBoxes('')).length, 0);
  assert.equal((await listBoxes('cliente-b')).length, 0);
  assert.deepEqual((await listBoxes('cliente-a')).map(record => record.id).sort(), original.map(record => record.id).sort());
  assert.equal(await claimGuestRecords('cliente-a'), 0);
  const [anonymous] = await addRecords([{ ...original[0], id: crypto.randomUUID() }], '');
  assert.equal(anonymous.ownerId, '');
  assert.equal((await listBoxes('cliente-a')).length, 4);
});
