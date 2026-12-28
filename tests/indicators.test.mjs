import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indicatorLabels,isIndicators,indicatorCaption,visibleIndicator } from '../dist/indicators.js';
import { isAnalysisResult } from '../dist/analysis.js';
import { addRecords,getBox } from '../dist/store.js';
import { synchronize } from '../dist/sync-core.js';
const ratings=()=>Object.fromEntries(Object.keys(indicatorLabels).map(key=>[key,{status:'assessed',score:3,evidence:'Região visível íntegra.',limitation:null}]));
const result=()=>({schemaVersion:1,rubricVersion:1,analyzedAt:new Date().toISOString(),model:'fixture',boxVisible:true,photoQuality:'boa',summary:'Caixa observada.',fields:{shape:null,material:null,colors:null,entrance:null,visibleModules:null,cover:null,support:null,externalCondition:null,visibleMarkings:null},notes:[],indicators:ratings()});
test('Escala tem estados distintos e rejeita notas desconhecidas como zero ou três',()=>{
  const data=ratings();assert.equal(isIndicators(data),true);
  data.moduleFit={status:'not_applicable',score:null,evidence:'Corpo único.',limitation:'Sem módulos separados.'};
  data.coverCondition={status:'not_evaluable',score:null,evidence:'Região fora da foto.',limitation:'Abrigo não visível.'};
  assert.equal(isIndicators(data),true);assert.equal(indicatorCaption(data.moduleFit),'Não aplicável');
  assert.equal(indicatorCaption(data.coverCondition),'Não avaliável');
  assert.equal(indicatorCaption(data.bodyIntegrity),'3 · Bom');
  data.coverCondition.score=3;assert.equal(isIndicators(data),false);
  const bad=result();bad.indicators.bodyIntegrity.score=0;assert.equal(isAnalysisResult(bad),false);
});
test('Notas chegam a uma ficha existente sem alterar número, foto ou propriedade',async()=>{
  const owner='score-owner',id=crypto.randomUUID(),createdAt=new Date().toISOString();
  await addRecords([{id,createdAt,width:100,height:100,photo:new Blob(['keep-photo'],{type:'image/jpeg'})}],owner);
  const cloud={id,number:4,createdAt,width:100,height:100,bytes:10,version:'8',syncedAt:createdAt,analysisStatus:'completed',analysis:result()};
  let downloads=0,upgrades=0;
  await synchronize(owner,{async upload(){return cloud;},async upgradeIndicators(){upgrades++;},async list(){return {boxes:[cloud],cursor:'8',hasMore:false};},async photo(){downloads++;throw Error('Não deve baixar');}});
  const saved=await getBox(id,owner);
  assert.equal(saved.number,4);assert.equal(saved.analysis.indicators.bodyIntegrity.score,3);
  assert.equal(await saved.photo.text(),'keep-photo');assert.equal(downloads,0);assert.equal(upgrades,1);
  assert.equal(await getBox(id,'other'),undefined);
});

test('Fichas já armazenadas recebem correções conservadoras sem alterar a resposta original',()=>{
  const good={status:'assessed',score:3,evidence:'Um corpo único visível.',limitation:null};
  assert.equal(visibleIndicator('moduleFit',good,{visibleModules:{value:'1'}}).status,'not_applicable');
  assert.equal(good.score,3);
  const ambiguous={status:'assessed',score:2,evidence:'Material próximo à abertura.',limitation:'Não é possível distinguir se é material natural.'};
  assert.equal(visibleIndicator('entranceObstruction',ambiguous,{}).score,null);
  const blocked={...ambiguous,evidence:'Folha bloqueando parcialmente a abertura.',limitation:null};
  assert.equal(visibleIndicator('entranceObstruction',blocked,{}).score,2);
  assert.equal(visibleIndicator('coverCondition',good,{cover:{value:'Tampa superior'}}).score,null);
  assert.equal(visibleIndicator('coverCondition',{...good,evidence:'Cobertura maior acima da caixa íntegra.'},{}).score,3);
});
