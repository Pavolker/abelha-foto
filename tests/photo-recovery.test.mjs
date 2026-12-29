import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, getBox, getMeta, setMeta, listBoxes, addRecords, mergeSynced } from '../dist/store.js';
import { recoverSyncedPhoto } from '../dist/sync-core.js';

test('Migração de v2 e recuperação mantêm número, análise e isolamento da foto', async () => {
  const id=crypto.randomUUID(), owner='safari-recovery';
  const createdAt=new Date().toISOString();
  await new Promise((resolve,reject)=>{
    const request=indexedDB.open('caixa-photo-v1',2);
    request.onupgradeneeded=()=>{
      const db=request.result;
      db.createObjectStore('boxes',{keyPath:'id'}).createIndex('number','number',{unique:true});
      db.createObjectStore('meta');
      const records=db.createObjectStore('records',{keyPath:['ownerId','id']});
      records.createIndex('owner','ownerId');records.createIndex('ownerNumber',['ownerId','number'],{unique:true});
      records.put({id,ownerId:owner,number:3,createdAt,width:100,height:100,syncedAt:createdAt,analysisStatus:'completed',analysis:{summary:'Resultado preservado'},photo:new Blob(['damaged-local-copy'],{type:'image/jpeg'})});
    };
    request.onsuccess=()=>{request.result.close();resolve();};request.onerror=()=>reject(request.error);
  });
  const db=await openDatabase();assert.equal(db.version,3);
  await setMeta(`cursor:${owner}`,'24');
  const healthy=new Blob(['healthy-jpeg-bytes'],{type:'image/jpeg'});
  let downloads=0;
  await recoverSyncedPhoto(owner,id,{async photo(requestedId){assert.equal(requestedId,id);downloads++;return healthy;}});
  const recovered=await getBox(id,owner);
  assert.equal(downloads,1);assert.equal(recovered.number,3);assert.equal(recovered.createdAt,createdAt);
  assert.equal(recovered.analysis.summary,'Resultado preservado');assert.equal(recovered.analysisStatus,'completed');
  assert.equal(await recovered.photo.text(),'healthy-jpeg-bytes');
  assert.equal(await getMeta(`cursor:${owner}`),'24');
  assert.equal((await listBoxes(owner)).length,1);
  assert.equal(await getBox(id,'other-account'),undefined);
  await assert.rejects(recoverSyncedPhoto('other-account',id,{async photo(){throw new Error('Não deve baixar para outra conta');}}));
  const raw=await new Promise((resolve,reject)=>{
    const tx=db.transaction('records','readonly');const request=tx.objectStore('records').get([owner,id]);
    tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);
  });
  assert.ok(raw.photoBytes instanceof ArrayBuffer);assert.equal(raw.photo,undefined);
});
test('Atualizações de metadados não reutilizam Blob persistido nem alteram os bytes da foto',async()=>{
  const owner='durable-bytes';
  const photo=new Blob(['original-photo-bytes'],{type:'image/jpeg'});
  const [record]=await addRecords([{id:crypto.randomUUID(),createdAt:new Date().toISOString(),width:100,height:100,photo}],owner);
  for(let index=0;index<6;index++){
    await mergeSynced({...record,syncedAt:new Date().toISOString(),analysisStatus:index===5?'completed':'processing'},undefined,owner);
    assert.equal(await (await getBox(record.id,owner)).photo.text(),'original-photo-bytes');
  }
});
test('Falha de recuperação preserva a cópia atual e não cria ficha sem proprietário',async()=>{
  const owner='repair-failure';
  const [record]=await addRecords([{id:crypto.randomUUID(),createdAt:new Date().toISOString(),width:20,height:20,photo:new Blob(['keep-me'],{type:'image/jpeg'})}],owner);
  await mergeSynced({...record,syncedAt:new Date().toISOString()},undefined,owner);
  await assert.rejects(recoverSyncedPhoto(owner,record.id,{async photo(){return new Blob(['not-a-photo'],{type:'text/html'});}}));
  assert.equal(await (await getBox(record.id,owner)).photo.text(),'keep-me');
  await assert.rejects(recoverSyncedPhoto(owner,record.id,{async photo(){throw new Error('offline');}}));
  assert.equal((await listBoxes(owner)).length,1);
  const [pending]=await addRecords([{id:crypto.randomUUID(),createdAt:new Date().toISOString(),width:20,height:20,photo:new Blob(['pending'],{type:'image/jpeg'})}],owner);
  await assert.rejects(recoverSyncedPhoto(owner,pending.id,{async photo(){throw new Error('Não deve baixar ficha não sincronizada');}}));
});
