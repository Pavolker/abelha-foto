import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { addRecords, deleteRecord, getBox, getPendingDeletes, listBoxes, setOwner, updateRecord } from '../dist/store.js';
import { synchronize } from '../dist/sync-core.js';
import { BEE_SPECIES, findSpecies } from '../dist/species.js';
import { TERRITORY_ZONES, findZone } from '../dist/zones.js';

const photo = (label = 'img') => new Blob([label], { type: 'image/jpeg' });
const owner = 'user-lifecycle';

test('Edição local de número/anotação e exclusão sincronizam sem duplicar nem vazar', async () => {
  setOwner(owner);
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  await addRecords([
    { id: firstId, createdAt: '2026-12-29T10:00:00.000Z', photo: photo('a'), width: 100, height: 100 },
    { id: secondId, createdAt: '2026-12-29T10:01:00.000Z', photo: photo('b'), width: 100, height: 100 },
  ], owner);

  // Não permite colisão de número com outra ficha
  await assert.rejects(() => updateRecord(secondId, { number: 1 }, owner), /em uso/);

  // Atualiza anotação, espécie e número livre localmente
  assert.equal(BEE_SPECIES.length, 8);
  assert.equal(findSpecies('tetragonisca-angustula')?.commonName, 'Jataí');
  assert.equal(TERRITORY_ZONES.length, 5);
  assert.equal(findZone('zona-5')?.name, 'Zona 5');
  const updated = await updateRecord(secondId, {
    number: 10, userNote: 'Jataí canto norte', speciesId: 'tetragonisca-angustula', zoneId: 'zona-5',
    boxOrigin: 'Divisão', boxCreatedDate: '2026-01-15', divisionDate: '2026-06-10',
    attackDate: '2026-08-01', attackType: 'Forídeos',
    honeyHarvestDate: '2026-11-20', honeyQuantity: '450 ml', moduleCount: 3,
  }, owner);
  assert.equal(updated.number, 10);
  assert.equal(updated.userNote, 'Jataí canto norte');
  assert.equal(updated.speciesId, 'tetragonisca-angustula');
  assert.equal(updated.zoneId, 'zona-5');
  assert.equal(updated.boxOrigin, 'Divisão');
  assert.equal(updated.moduleCount, 3);

  // Exclui ficha ainda não sincronizada: não entra em pendingDeletes
  await deleteRecord(firstId, owner);
  assert.equal(await getBox(firstId, owner), undefined);
  assert.deepEqual(await getPendingDeletes(owner), []);

  // Sincroniza a ficha restante (upload + patch de userNote)
  const cloud = new Map();
  let version = 1;
  const transport = {
    async upload(record) {
      const saved = {
        id: record.id, number: record.number, createdAt: record.createdAt,
        width: record.width, height: record.height, bytes: record.photo.size,
        version: String(version++), syncedAt: new Date().toISOString(),
        userNote: null, deletedAt: null, analysisStatus: 'queued', analysis: null, analysisError: null,
      };
      cloud.set(record.id, saved);
      return saved;
    },
    async update(record) {
      const current = cloud.get(record.id);
      const saved = {
        ...current,
        number: record.number, userNote: record.userNote ?? null, speciesId: record.speciesId ?? null, zoneId: record.zoneId ?? null,
        boxOrigin: record.boxOrigin ?? null, boxCreatedDate: record.boxCreatedDate ?? null, divisionDate: record.divisionDate ?? null,
        attackDate: record.attackDate ?? null, attackType: record.attackType ?? null,
        honeyHarvestDate: record.honeyHarvestDate ?? null, honeyQuantity: record.honeyQuantity ?? null, moduleCount: record.moduleCount ?? null,
        version: String(version++), syncedAt: new Date().toISOString(),
      };
      cloud.set(record.id, saved);
      return saved;
    },
    async remove(id) {
      const current = cloud.get(id);
      if (current) cloud.set(id, { ...current, deletedAt: new Date().toISOString(), version: String(version++) });
    },
    async list(cursor) {
      const boxes = [...cloud.values()].filter(item => Number(item.version) > Number(cursor));
      return { boxes, cursor: boxes.at(-1)?.version || cursor, hasMore: false };
    },
    async photo() { return photo('cloud'); },
  };

  await synchronize(owner, transport);
  const synced = await getBox(secondId, owner);
  assert.equal(synced?.number, 10);
  assert.equal(synced?.userNote, 'Jataí canto norte');
  assert.equal(synced?.speciesId, 'tetragonisca-angustula');
  assert.equal(synced?.zoneId, 'zona-5');
  assert.equal(synced?.boxOrigin, 'Divisão');
  assert.equal(synced?.honeyQuantity, '450 ml');
  assert.equal(synced?.moduleCount, 3);
  assert.ok(synced?.syncedAt);

  // Edita após sincronização e envia PATCH na próxima sincronização
  await updateRecord(secondId, { number: 11, userNote: 'Mandaçaia' }, owner);
  await synchronize(owner, transport);
  assert.equal(cloud.get(secondId).number, 11);
  assert.equal(cloud.get(secondId).userNote, 'Mandaçaia');

  // Exclui ficha já sincronizada: entra em pendingDeletes e envia DELETE
  await deleteRecord(secondId, owner);
  assert.deepEqual(await getPendingDeletes(owner), [secondId]);
  await synchronize(owner, transport);
  assert.deepEqual(await getPendingDeletes(owner), []);
  assert.ok(cloud.get(secondId).deletedAt);
  assert.deepEqual(await listBoxes(owner), []);
});
