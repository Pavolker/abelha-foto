import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecords, listBoxes } from '../dist/store.js';
const record = (extra = {}) => ({ id: crypto.randomUUID(), photo: new Blob(['photo-bytes'], { type: 'image/jpeg' }), createdAt: new Date().toISOString(), width: 100, height: 100, ...extra });

test('Fichas persistem com numeração segura e restauração sem duplicação', async t => {
  let first;
  await t.test('Uma foto cria uma ficha e a próxima recebe outro número', async () => {
    assert.equal((await listBoxes()).length, 0);
    [first] = await addRecords([record()]);
    const [second] = await addRecords([record()]);
    assert.equal(first.number, 1);
    assert.equal(second.number, 2);
    const persisted = await listBoxes();
    assert.equal(persisted.length, 2);
    assert.equal(await persisted[0].photo.text(), 'photo-bytes');
  });
  await t.test('Gravações simultâneas não reutilizam números', async () => {
    const groups = await Promise.all(Array.from({ length: 10 }, () => addRecords([record()])));
    const numbers = groups.flat().map(item => item.number).sort((a, b) => a - b);
    assert.deepEqual(numbers, [3,4,5,6,7,8,9,10,11,12]);
  });
  await t.test('Restaurar uma ficha conhecida não duplica nem consome número', async () => {
    assert.deepEqual(await addRecords([first]), []);
    const [next] = await addRecords([record()]);
    assert.equal(next.number, 13);
  });
  await t.test('Restauração preserva número livre e resolve colisão', async () => {
    const [preserved] = await addRecords([record({ preferredNumber: 100 })]);
    assert.equal(preserved.number, 100);
    const [collision] = await addRecords([record({ preferredNumber: 2 })]);
    assert.equal(collision.number, 101);
    const repeated = record();
    assert.equal((await addRecords([repeated, repeated])).length, 1);
    const all = await listBoxes();
    assert.equal(new Set(all.map(item => item.number)).size, all.length);
    assert.equal(new Set(all.map(item => item.id)).size, all.length);
  });
});
