import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from 'pg';
import sharp from 'sharp';
import { toNodeHandler } from 'better-auth/node';
import { createAuth } from '../dist/auth.js';
import { migrate } from '../dist/migrate.js';
import { BoxRepository } from '../dist/boxes.js';
import { createApp } from '../dist/app.js';
import { AnalysisQueue } from '../dist/analysis-worker.js';
import { MeliponaryDiagnoser } from '../dist/diagnosis.js';

const database = process.env.TEST_DATABASE_URL;
test('API real PostgreSQL: isolamento, repetição de envio, concorrência e falha de armazenamento', { skip: !database }, async t => {
  const schema = `test_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: database });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString: database, options: `-c search_path=${schema}` });
  const auth = createAuth(pool, { APP_ORIGIN: 'http://localhost', BETTER_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(), NODE_ENV: 'test', GOOGLE_CLIENT_ID: 'local-test.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: crypto.randomUUID() });
  let server;
  try {
    await migrate(pool, auth);
    const a = crypto.randomUUID(); const b = crypto.randomUUID();
    await pool.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,'Teste A',$2,true,now(),now()),($3,'Teste B',$4,true,now(),now())`, [a, `a-${a}@example.invalid`, b, `b-${b}@example.invalid`]);
    const files = new Map();
    let writes = 0; let failNext = false;
    const photos = {
      async put(key, value) { if (failNext) { failNext = false; throw new Error('Storage indisponível'); } writes++; files.set(key, value); },
      async get(key) { return files.get(key); },
      async delete(key) { files.delete(key); },
    };
    const queue = new AnalysisQueue(pool);
    const diagnoser = new MeliponaryDiagnoser(pool, 'fixture-key', 'gemini-3.5-flash-lite', async () => ({
      status: 'completed',
      outputs: [{
        type: 'text',
        text: JSON.stringify({
          overallStatus: 'atencao',
          executiveSummary: 'Meliponário em boa estrutura geral, com atenção à Caixa 099.',
          strengths: ['Boa diversidade de espécies'],
          risksAndAlerts: ['Ataque de formigas na Zona 5'],
          priorityActions: [{ priority: 'alta', action: 'Revisar proteção contra formigas', target: 'Caixa 099 (Zona 5)' }],
          zoneInsights: [{ zone: 'Zona 5', summary: 'Concentra manejo recente.' }],
          limitations: ['Avaliação baseada apenas em registros externos.'],
        }),
      }],
    }));
    const app = createApp({ origin: 'http://localhost', googleConfigured: false, boxes: new BoxRepository(pool, photos), analysisAvailable: true, retryAnalysis: (owner,id) => queue.retry(owner,id), upgradeIndicators:owner=>queue.upgradeIndicators(owner), diagnoseMeliponary: owner => diagnoser.diagnose(owner), authHandler: toNodeHandler(auth), userId: async request => request.headers.cookie === 'test=a' ? a : request.headers.cookie === 'test=b' ? b : null, healthy: async () => { await pool.query('SELECT 1'); } });
    server = await new Promise(resolve => { const handle = app.listen(0, '127.0.0.1', () => resolve(handle)); });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#84a18a' } }).jpeg().toBuffer();
    const headers = (owner = a) => ({ Cookie: owner === a ? 'test=a' : 'test=b', 'X-Client-Id': owner, Origin: 'http://localhost' });
    const put = (id, owner = a, overrides = {}) => fetch(`${base}/boxes/${id}`, { method: 'PUT', headers: { ...headers(owner), 'Content-Type': 'image/jpeg', 'X-Box-Created-At': new Date().toISOString(), 'X-Box-Number': '1', ...overrides }, body: jpeg });
    let id;
    await t.test('Sessão ausente não tem acesso; handler real de autenticação responde sem criar conta', async () => {
      assert.equal((await fetch(`${base}/boxes`)).status, 401);
      const session = await fetch(`${base}/auth/get-session`);
      assert.equal(session.status, 200);
      assert.equal(await session.json(), null);
    });
    await t.test('Login Google prepara retorno correto e pede apenas identificação básica', async () => {
      const response = await fetch(`${base}/auth/sign-in/social`, { method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'google', callbackURL: 'http://localhost/' }), redirect: 'manual' });
      assert.equal(response.status, 200);
      const payload = await response.json();
      const url = new URL(payload.url);
      assert.equal(url.origin, 'https://accounts.google.com');
      assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost/api/auth/callback/google');
      assert.deepEqual(new Set(url.searchParams.get('scope').split(' ')), new Set(['openid', 'email', 'profile']));
      assert.match(response.headers.get('Set-Cookie'), /HttpOnly/i);
    });
    await t.test('Envio repetido do mesmo UUID cria uma só ficha e um só objeto', async () => {
      id = crypto.randomUUID();
      const first = await put(id); assert.equal(first.status, 200);
      const data = await first.json(); assert.equal(data.number, 1);
      const second = await put(id); assert.equal(second.status, 200);
      assert.deepEqual(await second.json(), data);
      assert.equal(writes, 1);
    });
    await t.test('Outro cliente não lista nem baixa a foto; trocar cabeçalho não troca proprietário', async () => {
      const list = await fetch(`${base}/boxes`, { headers: headers(b) });
      assert.deepEqual((await list.json()).boxes, []);
      assert.equal((await fetch(`${base}/boxes/${id}/photo`, { headers: headers(b) })).status, 404);
      assert.equal((await fetch(`${base}/boxes/${id}/photo`, { headers: { ...headers(b), 'X-Client-Id': a } })).status, 409);
      const own = await fetch(`${base}/boxes/${id}/photo`, { headers: headers(a) });
      assert.equal(own.status, 200); assert.equal(own.headers.get('Content-Type'), 'image/jpeg');
      assert.match(own.headers.get('Cache-Control'), /no-store/);
    });
    await t.test('Concorrência entre aparelhos resolve números sem duplicar', async () => {
      const responses = await Promise.all(Array.from({ length: 6 }, () => put(crypto.randomUUID())));
      const numbers = [];
      for (const response of responses) { assert.equal(response.status, 200); numbers.push((await response.json()).number); }
      assert.deepEqual(numbers.sort((x, y) => x - y), [2,3,4,5,6,7]);
    });
    await t.test('Falha no bucket não confirma ficha nem consome seu número', async () => {
      const failedId = crypto.randomUUID(); failNext = true;
      assert.equal((await put(failedId, b)).status, 503);
      const list = await fetch(`${base}/boxes`, { headers: headers(b) });
      assert.equal((await list.json()).boxes.length, 0);
      const retry = await put(failedId, b); assert.equal(retry.status, 200);
      assert.equal((await retry.json()).number, 1);
    });
    await t.test('Origem estranha e imagem inválida são recusadas', async () => {
      assert.equal((await put(crypto.randomUUID(), a, { Origin: 'https://other.example' })).status, 403);
      const invalid = await fetch(`${base}/boxes/${crypto.randomUUID()}`, { method: 'PUT', headers: { ...headers(a), 'Content-Type': 'image/jpeg', 'X-Box-Created-At': new Date().toISOString() }, body: Buffer.from('not a photo') });
      assert.equal(invalid.status, 400);
      assert.equal((await fetch(`${base}/boxes?after=not-a-cursor`, { headers: headers(a) })).status, 400);
    });
    await t.test('Nova tentativa de análise exige sessão, origem e proprietário; nunca repete resultado pronto', async () => {
      await pool.query(`UPDATE boxes SET analysis_status='failed',analysis_error='billing' WHERE client_id=$1 AND id=$2`,[a,id]);
      const endpoint = `${base}/boxes/${id}/analysis/retry`;
      assert.equal((await fetch(endpoint,{method:'POST'})).status,401);
      assert.equal((await fetch(endpoint,{method:'POST',headers:headers(b)})).status,409);
      assert.equal((await fetch(endpoint,{method:'POST',headers:{...headers(a),Origin:'https://other.example'}})).status,403);
      assert.equal((await fetch(endpoint,{method:'POST',headers:headers(a)})).status,202);
      assert.equal((await fetch(endpoint,{method:'POST',headers:headers(a)})).status,409);
    });
    await t.test('Upgrade das notas só afeta a conta autenticada e exige origem correta',async()=>{
      const endpoint=`${base}/boxes/analysis/upgrade`;
      assert.equal((await fetch(endpoint,{method:'POST'})).status,401);
      assert.equal((await fetch(endpoint,{method:'POST',headers:{...headers(a),Origin:'https://other.example'}})).status,403);
      const response=await fetch(endpoint,{method:'POST',headers:headers(b)});
      assert.equal(response.status,202);assert.equal((await response.json()).queued,0);
    });
    await t.test('Diagnóstico geral exige sessão e origem, isola cliente e retorna parecer estruturado', async () => {
      const endpoint = `${base}/meliponary/diagnosis`;
      assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401);
      assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers(a), Origin: 'https://other.example' } })).status, 403);
      assert.equal((await fetch(endpoint, { method: 'POST', headers: { ...headers(b), 'X-Client-Id': a } })).status, 409);
      const ok = await fetch(endpoint, { method: 'POST', headers: headers(a) });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.equal(body.overallStatus, 'atencao');
      assert.ok(body.totalBoxes >= 1);
      assert.equal(body.priorityActions[0].priority, 'alta');
    });
    await t.test('Edição (PATCH) e exclusão (DELETE) respeitam isolamento, conflito de número e removem foto do S3', async () => {
      // Outro cliente não edita nem exclui ficha alheia
      const otherPatch = await fetch(`${base}/boxes/${id}`, { method: 'PATCH', headers: { ...headers(b), 'Content-Type': 'application/json' }, body: JSON.stringify({ userNote: 'invasão' }) });
      assert.equal(otherPatch.status, 404);
      // Conflito de número com outra ficha existente (número 2 pertence a outra caixa de a)
      const conflict = await fetch(`${base}/boxes/${id}`, { method: 'PATCH', headers: { ...headers(a), 'Content-Type': 'application/json' }, body: JSON.stringify({ number: 2 }) });
      assert.equal(conflict.status, 409);
      assert.equal((await conflict.json()).code, 'NUMBER_CONFLICT');
      // Edição válida atualiza número, espécie, zona, manejo e anotação
      const okPatch = await fetch(`${base}/boxes/${id}`, {
        method: 'PATCH',
        headers: { ...headers(a), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: 99, userNote: 'Caixa revisada', speciesId: 'melipona-quadrifasciata', zoneId: 'zona-5',
          boxOrigin: 'Isca / Captura', boxCreatedDate: '2026-02-01', divisionDate: '2026-07-12',
          attackDate: '2026-09-03', attackType: 'Formigas', honeyHarvestDate: '2026-12-01',
          honeyQuantity: '600 ml', moduleCount: 4,
        }),
      });
      assert.equal(okPatch.status, 200);
      const updated = await okPatch.json();
      assert.equal(updated.number, 99);
      assert.equal(updated.userNote, 'Caixa revisada');
      assert.equal(updated.speciesId, 'melipona-quadrifasciata');
      assert.equal(updated.zoneId, 'zona-5');
      assert.equal(updated.boxOrigin, 'Isca / Captura');
      assert.equal(updated.honeyQuantity, '600 ml');
      assert.equal(updated.moduleCount, 4);
      // Exclusão marca deletedAt, remove foto e retorna 404 na foto
      const del = await fetch(`${base}/boxes/${id}`, { method: 'DELETE', headers: headers(a) });
      assert.equal(del.status, 204);
      assert.equal((await fetch(`${base}/boxes/${id}/photo`, { headers: headers(a) })).status, 404);
      assert.equal(files.has(`clients/${a}/boxes/${id}.jpg`), false);
    });
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
