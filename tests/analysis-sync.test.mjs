import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecords, getBox, getMeta, setMeta } from '../dist/store.js';
import { synchronize, isCloudBox, prepareAnalysisSync } from '../dist/sync-core.js';
import { visibleObservation } from '../dist/analysis.js';

test('Dados analisados atualizam ficha existente sem baixar novamente nem alterar a foto', async () => {
  const id = crypto.randomUUID(), owner = 'analysis-owner';
  await addRecords([{ id, createdAt:new Date().toISOString(), width:100,height:100,photo:new Blob(['original-photo'],{type:'image/jpeg'}) }],owner);
  let version = '1', downloads = 0;
  const cloud = () => ({ id, number:1, createdAt:new Date().toISOString(), syncedAt:new Date().toISOString(), width:100,height:100,bytes:14,version,
    analysisStatus:version==='1'?'queued':'completed', analysis:version==='1'?null:{ schemaVersion:1,analyzedAt:new Date().toISOString(),model:'fixture',boxVisible:true,photoQuality:'boa',summary:'Caixa visível.',fields:{shape:{value:'Retangular',confidence:'alta',evidence:'Faces retas.'},material:null,colors:null,entrance:null,visibleModules:null,cover:null,support:null,externalCondition:null,visibleMarkings:null},notes:[] } });
  const transport = { async upload() { return cloud(); }, async list(cursor) { return {boxes:cursor===version?[]:[cloud()],cursor:version,hasMore:false}; },async photo() { downloads++;throw new Error('Não deveria baixar'); } };
  await synchronize(owner,transport); version='2'; await synchronize(owner,transport);
  const local = await getBox(id,owner);
  assert.equal(local.analysis.fields.shape.value,'Retangular');
  assert.equal(await local.photo.text(),'original-photo'); assert.equal(downloads,0);
  assert.equal(await getBox(id,'other-owner'),undefined);
  assert.equal(isCloudBox({...cloud(),analysis:{species:'inventada'}}),false);
});
test('Atualização de fichas antigas repuxa metadados uma única vez por conta',async()=>{
  await setMeta('cursor:legacy-analysis','999'); await setMeta('cursor:other-analysis','77');
  await prepareAnalysisSync('legacy-analysis');
  assert.equal(await getMeta('cursor:legacy-analysis'),'0');
  assert.equal(await getMeta('cursor:other-analysis'),'77');
  await setMeta('cursor:legacy-analysis','123');
  await prepareAnalysisSync('legacy-analysis');
  assert.equal(await getMeta('cursor:legacy-analysis'),'123');
});
test('Ficha não exibe leitura parcial como inscrição nem material incerto como identificação',()=>{
  const field={value:'Woraba',confidence:'media',evidence:'Texto parcialmente legível.'};
  assert.equal(visibleObservation('visibleMarkings',field),null);
  assert.equal(visibleObservation('material',{...field,value:'aparenta ser madeira'}),null);
  assert.equal(visibleObservation('visibleModules',{...field,confidence:'alta',value:'corpo e tampa'}),null);
  assert.equal(visibleObservation('shape',{...field,value:'cilíndrica'}).value,'cilíndrica');
});
