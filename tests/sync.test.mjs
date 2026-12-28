import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecords, getBox, getMeta, listBoxes, mergeSynced } from '../dist/store.js';
import { synchronize } from '../dist/sync-core.js';

const photo = () => new Blob(['jpeg-test'], { type: 'image/jpeg' });
const local = () => ({ id: crypto.randomUUID(), createdAt: new Date().toISOString(), photo: photo(), width: 100, height: 100 });
const cloud = (id, number, version = String(number)) => ({ id, number, version, createdAt: new Date().toISOString(), syncedAt: new Date().toISOString(), width: 100, height: 100, bytes: 9 });

test('Resposta perdida não perde a foto nem duplica a ficha no próximo envio', async () => {
  const [entry] = await addRecords([local()], 'retry');
  const server = new Map();
  let loseResponse = true;
  const transport = {
    async upload(record) {
      if (!server.has(record.id)) server.set(record.id, cloud(record.id, 1));
      if (loseResponse) { loseResponse = false; throw new Error('Resposta perdida'); }
      return server.get(record.id);
    },
    async list(cursor) { return { boxes: cursor === '0' ? [...server.values()] : [], cursor: '1', hasMore: false }; },
    async photo() { return photo(); },
  };
  await assert.rejects(synchronize('retry', transport));
  assert.equal((await getBox(entry.id, 'retry')).syncedAt, undefined);
  assert.equal(await (await getBox(entry.id, 'retry')).photo.text(), 'jpeg-test');
  await synchronize('retry', transport);
  assert.equal(server.size, 1);
  assert.equal((await listBoxes('retry')).length, 1);
  assert.ok((await getBox(entry.id, 'retry')).syncedAt);
  assert.equal((await listBoxes('other-account')).length, 0);
});

test('Download interrompido repete a página e só avança após salvar todas as fotos', async () => {
  const entries = [cloud(crypto.randomUUID(), 1), cloud(crypto.randomUUID(), 2)];
  let fail = true;
  const transport = {
    async upload() { throw new Error('Não deve enviar'); },
    async list(cursor) { return { boxes: cursor === '0' ? entries : [], cursor: '2', hasMore: false }; },
    async photo(id) { if (id === entries[1].id && fail) { fail = false; throw new Error('Sem conexão'); } return photo(); },
  };
  await assert.rejects(synchronize('download', transport));
  assert.equal(await getMeta('cursor:download'), undefined);
  assert.equal((await listBoxes('download')).length, 1);
  await synchronize('download', transport);
  assert.equal((await listBoxes('download')).length, 2);
  assert.equal(await getMeta('cursor:download'), '2');
});

test('Colisão de números offline preserva as duas fotos e confirma o número do servidor', async () => {
  const [pending] = await addRecords([local()], 'collision');
  const remote = cloud(crypto.randomUUID(), 1);
  await mergeSynced(remote, photo(), 'collision');
  assert.equal((await getBox(pending.id, 'collision')).number, 2);
  assert.equal((await getBox(remote.id, 'collision')).number, 1);
  assert.equal((await getBox(pending.id, 'collision')).syncedAt, undefined);
  assert.equal((await listBoxes('collision')).length, 2);
});
