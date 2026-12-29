import { Pool } from 'pg';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import { loadConfig } from './config.js';
import { createAuth } from './auth.js';
import { migrate } from './migrate.js';
import { S3Photos } from './photos.js';
import { BoxRepository } from './boxes.js';
import { createApp } from './app.js';
import { GeminiPhotoAnalyzer } from './analysis.js';
import { AnalysisQueue, startAnalysisWorker } from './analysis-worker.js';
import { MeliponaryDiagnoser } from './diagnosis.js';

const config = loadConfig();
const pool = new Pool({ connectionString: config.DATABASE_URL, max: 10, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 30_000 });
pool.on('error', () => console.error('Conexão PostgreSQL interrompida.'));
const auth = createAuth(pool, config);
await migrate(pool, auth);
const photos = new S3Photos(config);
const analysisAvailable = config.ANALYSIS_ENABLED === 'true' && Boolean(config.GEMINI_API_KEY);
const analysisQueue = new AnalysisQueue(pool, config.ANALYSIS_DAILY_LIMIT);
const stopAnalysis = analysisAvailable ? startAnalysisWorker(analysisQueue, photos, new GeminiPhotoAnalyzer(config.GEMINI_API_KEY!, config.GEMINI_VISION_MODEL)) : () => {};
const diagnoser = analysisAvailable ? new MeliponaryDiagnoser(pool, config.GEMINI_API_KEY!, config.GEMINI_VISION_MODEL) : null;
const app = createApp({
  origin: config.APP_ORIGIN,
  googleConfigured: Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET),
  boxes: new BoxRepository(pool, photos),
  analysisAvailable,
  retryAnalysis: (clientId, id) => analysisQueue.retry(clientId, id),
  upgradeIndicators: clientId => analysisQueue.upgradeIndicators(clientId),
  diagnoseMeliponary: diagnoser ? clientId => diagnoser.diagnose(clientId) : undefined,
  authHandler: toNodeHandler(auth),
  userId: async request => (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.user.id || null,
  healthy: async () => { await pool.query('SELECT 1'); },
});
const server = app.listen(config.PORT, '0.0.0.0', () => console.log(`Abelha Foto API pronta na porta ${config.PORT}.`));
server.requestTimeout = 60_000;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => {
  stopAnalysis();
  server.close(() => { void pool.end().then(() => process.exit(0)); });
  setTimeout(() => process.exit(1), 15_000).unref();
});
