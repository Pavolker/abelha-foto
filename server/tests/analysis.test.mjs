import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GeminiPhotoAnalyzer, AnalysisError, parseVisualAnalysis, parseScoredAnalysis } from '../dist/analysis.js';

const visual = () => ({ boxVisible: true, photoQuality: 'boa', summary: 'Caixa retangular de madeira aparente.', fields: {
  shape: { value: 'Retangular', confidence: 'alta', evidence: 'Faces externas retas visíveis.' },
  material: null, colors: null, entrance: null, visibleModules: null, cover: null, support: null, externalCondition: null, visibleMarkings: null,
}, notes: ['A foto mostra apenas o exterior.'] });
const ratings = () => Object.fromEntries(['bodyIntegrity','moduleFit','lidCondition','supportIntegrity','entranceObstruction','entranceAccess','coverCondition','labelLegibility'].map(key=>[key,{status:'assessed',score:3,evidence:'Componente íntegro na região visível.',limitation:null}]));
const scored = () => ({...visual(),indicators:ratings()});
test('Contrato de visão: foto privada enviada como bytes, saída validada e sem persistência da resposta', async () => {
  let request;
  const analyzer = new GeminiPhotoAnalyzer('local-fixture-only', 'gemini-3.5-flash-lite', async params => {
    request = params;
    return { status: 'completed', outputs: [{ type: 'text', text: JSON.stringify(scored()) }] };
  });
  const result = await analyzer.analyze(Buffer.from('local-photo'));
  assert.equal(result.fields.shape.value, 'Retangular');
  assert.equal(result.fields.entrance, null);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.rubricVersion, 1);
  assert.equal(result.indicators.bodyIntegrity.score, 3);
  assert.equal(result.model, 'gemini-3.5-flash-lite');
  assert.equal(request.store, false);
  assert.equal(request.response_format.mime_type, 'application/json');
  assert.equal(request.input[1].type, 'image');
  assert.equal(request.input[1].mime_type, 'image/jpeg');
  assert.ok(typeof request.input[1].data === 'string' && request.input[1].data.length > 0);
  assert.ok(!JSON.stringify(request).includes('https://railway'));
});
test('Notas desconhecidas são nulas; foto insuficiente não recebe nota boa de conservação',()=>{
  const data=scored();data.indicators.moduleFit={status:'not_applicable',score:3,evidence:'Corpo único visível.',limitation:null};
  data.indicators.coverCondition={status:'not_evaluable',score:1,evidence:'Telhado fora do enquadramento.',limitation:'Não é possível ver o abrigo.'};
  const result=parseScoredAnalysis(data);
  assert.equal(result.indicators.moduleFit.score,null);assert.equal(result.indicators.coverCondition.score,null);
  const insufficient=parseScoredAnalysis({...scored(),photoQuality:'insuficiente'});
  assert.equal(insufficient.indicators.bodyIntegrity.status,'not_evaluable');assert.equal(insufficient.indicators.bodyIntegrity.score,null);
  assert.equal(insufficient.indicators.imageQuality.score,1);
  const invalid=scored();invalid.indicators.bodyIntegrity.score=0;assert.throws(()=>parseScoredAnalysis(invalid));
  assert.throws(()=>parseScoredAnalysis(visual()));
});
test('Foto insuficiente nunca produz campos preenchidos; espécie é recusada pelo contrato', () => {
  const noBox = parseVisualAnalysis({ ...visual(), boxVisible: false });
  assert.ok(Object.values(noBox.fields).every(field => field === null));
  const blurry = parseVisualAnalysis({ ...visual(), photoQuality: 'insuficiente' });
  assert.ok(Object.values(blurry.fields).every(field => field === null));
  assert.throws(() => parseVisualAnalysis({ ...visual(), species: 'inventada' }));
  assert.throws(() => parseVisualAnalysis({ ...visual(), fields: { ...visual().fields, shape: { value: 'Incerto', confidence: 'baixa', evidence: 'Não visível' } } }));
});
test('Revisão das fotos reais: inscrições ilegíveis e módulos confundidos com peças ficam desconhecidos',()=>{
  const field=(value,confidence='alta')=>({value,confidence,evidence:'Evidência visual da foto.'});
  const parsed=parseVisualAnalysis({...visual(),fields:{...visual().fields,
    visibleMarkings:field('.'),visibleModules:field('corpo principal, tampa e entrada'),material:field('aparenta ser madeira','media')}});
  assert.equal(parsed.fields.visibleMarkings,null);assert.equal(parsed.fields.visibleModules,null);assert.equal(parsed.fields.material,null);
  assert.equal(parseVisualAnalysis({...visual(),fields:{...visual().fields,visibleMarkings:field('sem inscrições legíveis')}}).fields.visibleMarkings,null);
  assert.equal(parseVisualAnalysis({...visual(),fields:{...visual().fields,visibleModules:field('2')}}).fields.visibleModules.value,'2');
});
test('Saldo insuficiente não dispara repetição automática; falha transitória pode repetir', async () => {
  const billing = new GeminiPhotoAnalyzer('fixture-key', undefined, async () => {
    throw Object.assign(new Error('Billing hard limit reached'), { status: 402 });
  });
  await assert.rejects(billing.analyze(Buffer.from('photo')), error => error instanceof AnalysisError && error.code === 'billing' && !error.retryable);
  const transient = new GeminiPhotoAnalyzer('fixture-key', undefined, async () => {
    throw Object.assign(new Error('Service unavailable'), { status: 503 });
  });
  await assert.rejects(transient.analyze(Buffer.from('photo')), error => error.retryable);
});
test('Resposta incompleta ou JSON inválido não vira dados de uma ficha', async () => {
  for (const body of [{ status: 'incomplete', outputs: [] }, { status: 'completed', outputs: [{ type: 'text', text: '{}' }] }]) {
    const analyzer = new GeminiPhotoAnalyzer('fixture-key', undefined, async () => body);
    await assert.rejects(analyzer.analyze(Buffer.from('photo')), error => error.code === 'invalid_response');
  }
});

const database = process.env.TEST_DATABASE_URL;
test('Fila PostgreSQL: repetição, cursores, limites e isolamento', { skip: !database }, async t => {
  const { Pool } = await import('pg');
  const { createAuth } = await import('../dist/auth.js');
  const { migrate } = await import('../dist/migrate.js');
  const { BoxRepository } = await import('../dist/boxes.js');
  const { AnalysisQueue } = await import('../dist/analysis-worker.js');
  const schema = `analysis_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: database });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: database, options: `-c search_path=${schema}` });
  try {
    const auth = createAuth(pool, { APP_ORIGIN: 'http://localhost', BETTER_AUTH_SECRET: crypto.randomUUID()+crypto.randomUUID(), NODE_ENV: 'test' });
    await migrate(pool, auth);
    const a = crypto.randomUUID(), b = crypto.randomUUID();
    await pool.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,'A',$2,true,now(),now()),($3,'B',$4,true,now(),now())`, [a,`${a}@example.invalid`,b,`${b}@example.invalid`]);
    const files = new Map();
    const photos = { async put(key, bytes) { files.set(key, bytes); }, async get(key) { return files.get(key); } };
    const boxes = new BoxRepository(pool, photos), queue = new AnalysisQueue(pool);
    const make = owner => boxes.save(owner, { id: crypto.randomUUID(), createdAt: new Date().toISOString(), photo: Buffer.from('immutable-photo'), width: 20, height: 20 });
    const first = await make(a);
    const result = { ...visual(), schemaVersion: 1, analyzedAt: new Date().toISOString(), model: 'fixture' };
    await t.test('Dois workers não cobram duas vezes pela mesma fila; resultado chega pelo cursor incremental', async () => {
      const claims = await Promise.all([queue.claim(),queue.claim()]);
      const jobs = claims.filter(Boolean); assert.equal(jobs.length,1);
      assert.equal(jobs[0].id,first.id);
      assert.equal(await queue.finish(jobs[0],result),true);
      const page = await boxes.list(a, first.version);
      assert.equal(page.boxes.length,1); assert.equal(page.boxes[0].analysisStatus,'completed');
      assert.equal(page.boxes[0].analysis.fields.shape.value,'Retangular');
      assert.equal((await boxes.list(b,'0')).boxes.length,0);
      assert.equal((await boxes.photo(a,first.id)).toString(),'immutable-photo');
    });
    await t.test('Resposta atrasada de uma concessão expirada não sobrescreve a nova tentativa', async () => {
      await make(b);
      const old = await queue.claim();
      await pool.query(`UPDATE boxes SET analysis_available_at=now()-interval '1 second' WHERE client_id=$1 AND id=$2`,[old.client_id,old.id]);
      const current = await queue.claim();
      assert.notEqual(old.analysis_token,current.analysis_token);
      assert.equal(await queue.finish(old,result),false);
      assert.equal(await queue.finish(current,result),true);
    });
    await t.test('Limite diário adia o trabalho sem perder a foto; retry respeita proprietário e resultado pronto', async () => {
      const next = await make(a);
      assert.equal(await new AnalysisQueue(pool,1).claim(),null);
      const row = (await pool.query('SELECT analysis_status,analysis_available_at FROM boxes WHERE client_id=$1 AND id=$2',[a,next.id])).rows[0];
      assert.equal(row.analysis_status,'queued'); assert.ok(row.analysis_available_at > new Date());
      assert.equal(await queue.retry(a,first.id),false);
      await pool.query(`UPDATE boxes SET analysis_status='failed',analysis_error='billing' WHERE client_id=$1 AND id=$2`,[a,next.id]);
      assert.equal(await queue.retry(b,next.id),false);
      assert.equal(await queue.retry(a,next.id),true);
      const job = await queue.claim();
      await queue.finish(job,null,new AnalysisError('billing'));
      const final = (await boxes.list(a,'0')).boxes.find(box => box.id===next.id);
      assert.equal(final.analysisStatus,'failed'); assert.equal(final.analysisError,'billing');
      assert.equal((await boxes.photo(a,next.id)).toString(),'immutable-photo');
    });
    await t.test('Migração repetida preserva fichas e resultados',async () => {
      await migrate(pool,auth);
      assert.equal((await boxes.list(a,'0')).boxes.find(box => box.id===first.id).analysisStatus,'completed');
    });
    await t.test('Upgrade das notas é único por ficha e conta, preserva observações anteriores mesmo em falha',async()=>{
      assert.equal(await queue.upgradeIndicators(a),1);
      assert.equal(await queue.upgradeIndicators(a),0);
      assert.equal((await boxes.list(b,'0')).boxes[0].analysisStatus,'completed');
      const before=(await boxes.list(a,'0')).boxes.find(box=>box.id===first.id);
      assert.equal(before.analysis.fields.shape.value,'Retangular');assert.equal(before.analysisStatus,'queued');
      const job=await queue.claim();assert.equal(job.id,first.id);
      await queue.finish(job,null,new AnalysisError('billing'));
      assert.equal((await boxes.list(a,'0')).boxes.find(box=>box.id===first.id).analysis.fields.shape.value,'Retangular');
      assert.equal(await queue.upgradeIndicators(a),0);
    });
  } finally { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
});

test('Rubrica corrige contradições observadas nas quatro caixas sem atribuir defeito a peças naturais',()=>{
  const data=scored();
  data.fields.visibleModules={value:'1',confidence:'alta',evidence:'Um único corpo externo.'};
  data.fields.cover={value:'Tampa superior escura',confidence:'alta',evidence:'Tampa visível.'};
  data.indicators.entranceObstruction={status:'assessed',score:2,evidence:'Há material junto à abertura.',limitation:'Não é possível distinguir se é obstrução ou material natural.'};
  data.indicators.entranceAccess={status:'assessed',score:2,evidence:'Peça acoplada próxima à entrada.',limitation:null};
  const result=parseScoredAnalysis(data);
  assert.equal(result.indicators.moduleFit.status,'not_applicable');
  assert.equal(result.indicators.coverCondition.status,'not_evaluable');
  assert.equal(result.indicators.entranceObstruction.score,null);
  assert.equal(result.indicators.entranceAccess.score,null);
  const known=scored();
  known.indicators.entranceObstruction={status:'assessed',score:2,evidence:'Folha bloqueando parcialmente a abertura.',limitation:null};
  known.indicators.coverCondition.evidence='Cobertura maior acima da caixa íntegra.';
  assert.equal(parseScoredAnalysis(known).indicators.entranceObstruction.score,2);
  assert.equal(parseScoredAnalysis(known).indicators.coverCondition.score,3);
});
