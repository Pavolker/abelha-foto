import express, { type Request, type Response, type NextFunction, type RequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import sharp, { type OutputInfo } from 'sharp';
import { z } from 'zod';
import { NumberConflictError, type BoxRepository } from './boxes.js';
import type { MeliponaryDiagnosis } from './diagnosis.js';

export interface AppOptions {
  origin: string;
  googleConfigured: boolean;
  boxes: BoxRepository;
  authHandler: RequestHandler;
  userId: (request: Request) => Promise<string | null>;
  healthy: () => Promise<void>;
  analysisAvailable?: boolean;
  retryAnalysis?: (clientId: string, id: string) => Promise<boolean>;
  upgradeIndicators?: (clientId: string) => Promise<number>;
  diagnoseMeliponary?: (clientId: string) => Promise<MeliponaryDiagnosis>;
}
const idSchema = z.string().uuid();
const captureDate = z.string().datetime({ offset: true });
const preferredNumber = z.coerce.number().int().positive().max(1_000_000_000).optional();
const cursorSchema = z.string().regex(/^\d{1,18}$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const updateBoxSchema = z.object({
  number: z.number().int().positive().max(1_000_000_000).optional(),
  userNote: z.string().max(500).nullable().optional(),
  speciesId: z.string().regex(/^[a-z0-9-]{2,64}$/).nullable().optional(),
  zoneId: z.string().regex(/^[a-z0-9-]{2,32}$/).nullable().optional(),
  boxOrigin: z.string().max(120).nullable().optional(),
  boxCreatedDate: isoDate,
  divisionDate: isoDate,
  attackDate: isoDate,
  attackType: z.string().max(120).nullable().optional(),
  honeyHarvestDate: isoDate,
  honeyQuantity: z.string().max(80).nullable().optional(),
  moduleCount: z.number().int().min(1).max(50).nullable().optional(),
}).strict();
export function createApp(options: AppOptions) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-origin' } }));
  app.use('/api', (_request, response, next) => {
    response.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.get('/api/health', async (_request, response) => {
    try { await options.healthy(); response.json({ ok: true }); }
    catch { response.status(503).json({ ok: false }); }
  });
  app.get('/api/config', (_request, response) => response.json({ syncAvailable: options.googleConfigured, analysisAvailable: Boolean(options.analysisAvailable), indicatorRubricVersion: options.analysisAvailable && options.upgradeIndicators ? 1 : null }));
  app.all('/api/auth/*splat', options.authHandler);

  app.use('/api/boxes', async (request, response, next) => {
    try {
      const id = await options.userId(request);
      if (!id) { response.status(401).json({ error: 'Entre na sua conta para sincronizar.' }); return; }
      // Prevent an old tab from uploading its cached photos into another
      // account if a different tab changes the browser's session cookie.
      if (request.get('X-Client-Id') !== id) { response.status(409).json({ error: 'A conta mudou. Reabra a conexão.', code: 'ACCOUNT_CHANGED' }); return; }
      response.locals.clientId = id;
      if (!['GET', 'HEAD'].includes(request.method) && request.get('Origin') !== options.origin) { response.status(403).json({ error: 'Origem não permitida.' }); return; }
      next();
    } catch (error) { next(error); }
  });
  app.use('/api/boxes', rateLimit({ windowMs: 60_000, limit: 180, keyGenerator: (_request, response) => response.locals.clientId as string, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.get('/api/boxes', async (request, response, next) => {
    const cursor = cursorSchema.safeParse(request.query.after ?? '0');
    if (!cursor.success) { response.status(400).json({ error: 'Marcador de sincronização inválido.' }); return; }
    try { response.json(await options.boxes.list(response.locals.clientId, cursor.data)); }
    catch (error) { next(error); }
  });
  app.put('/api/boxes/:id', express.raw({ type: 'image/jpeg', limit: '5mb' }), async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    const date = captureDate.safeParse(request.get('X-Box-Created-At'));
    const number = preferredNumber.safeParse(request.get('X-Box-Number'));
    if (!id.success || !date.success || !number.success || !Buffer.isBuffer(request.body) || request.body.length === 0) { response.status(400).json({ error: 'Ficha ou foto inválida.' }); return; }
    if (Date.parse(date.data) > Date.now() + 86_400_000) { response.status(400).json({ error: 'Confira a data do dispositivo.' }); return; }
    let processed: { data: Buffer; info: OutputInfo };
    try { processed = await sharp(request.body, { limitInputPixels: 30_000_000, animated: false }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer({ resolveWithObject: true }); }
    catch { response.status(400).json({ error: 'Não foi possível ler a foto.' }); return; }
    try {
      const saved = await options.boxes.save(response.locals.clientId, { id: id.data, createdAt: date.data, preferredNumber: number.data, photo: processed.data, width: processed.info.width, height: processed.info.height });
      response.json(saved);
    } catch (error) { next(error); }
  });
  app.get('/api/boxes/:id/photo', async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) { response.status(400).json({ error: 'Ficha inválida.' }); return; }
    try {
      const photo = await options.boxes.photo(response.locals.clientId, id.data);
      if (!photo) { response.status(404).json({ error: 'Ficha não encontrada.' }); return; }
      response.type('image/jpeg').send(photo);
    } catch (error) { next(error); }
  });
  app.patch('/api/boxes/:id', express.json({ limit: '16kb' }), async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    const body = updateBoxSchema.safeParse(request.body);
    if (!id.success || !body.success) { response.status(400).json({ error: 'Dados de atualização inválidos.' }); return; }
    const trimOpt = (v: string | null | undefined) => v === undefined ? undefined : v === null ? null : v.trim() || null;
    try {
      const updated = await options.boxes.update(response.locals.clientId, id.data, {
        number: body.data.number,
        userNote: trimOpt(body.data.userNote),
        speciesId: body.data.speciesId,
        zoneId: body.data.zoneId,
        boxOrigin: trimOpt(body.data.boxOrigin),
        boxCreatedDate: body.data.boxCreatedDate,
        divisionDate: body.data.divisionDate,
        attackDate: body.data.attackDate,
        attackType: trimOpt(body.data.attackType),
        honeyHarvestDate: body.data.honeyHarvestDate,
        honeyQuantity: trimOpt(body.data.honeyQuantity),
        moduleCount: body.data.moduleCount,
      });
      if (!updated) { response.status(404).json({ error: 'Ficha não encontrada.' }); return; }
      response.json(updated);
    } catch (error) {
      if (error instanceof NumberConflictError) { response.status(409).json({ error: error.message, code: 'NUMBER_CONFLICT' }); return; }
      next(error);
    }
  });
  app.delete('/api/boxes/:id', async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) { response.status(400).json({ error: 'Ficha inválida.' }); return; }
    try {
      await options.boxes.delete(response.locals.clientId, id.data);
      response.status(204).end();
    } catch (error) { next(error); }
  });
  app.post('/api/boxes/:id/analysis/retry', rateLimit({ windowMs: 60_000, limit: 5, keyGenerator: (_request, response) => response.locals.clientId as string, standardHeaders: 'draft-8', legacyHeaders: false }), async (request, response, next) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) { response.status(400).json({ error: 'Ficha inválida.' }); return; }
    if (!options.analysisAvailable || !options.retryAnalysis) { response.status(503).json({ error: 'A análise de fotos ainda não está disponível.' }); return; }
    try {
      const changed = await options.retryAnalysis(response.locals.clientId, id.data);
      if (!changed) { response.status(409).json({ error: 'A ficha não está aguardando nova tentativa.' }); return; }
      response.status(202).json({ queued: true });
    } catch (error) { next(error); }
  });
  app.post('/api/boxes/analysis/upgrade', rateLimit({ windowMs: 60_000, limit: 3, keyGenerator: (_request, response) => response.locals.clientId as string, standardHeaders: 'draft-8', legacyHeaders: false }), async (_request, response, next) => {
    if (!options.analysisAvailable || !options.upgradeIndicators) { response.status(503).json({ error: 'Os indicadores ainda não estão disponíveis.' }); return; }
    try { response.status(202).json({ queued: await options.upgradeIndicators(response.locals.clientId), rubricVersion: 1 }); }
    catch (error) { next(error); }
  });
  app.use('/api/meliponary/diagnosis', async (request, response, next) => {
    try {
      const id = await options.userId(request);
      if (!id) { response.status(401).json({ error: 'Entre na sua conta para gerar o diagnóstico.' }); return; }
      if (request.get('X-Client-Id') !== id) { response.status(409).json({ error: 'A conta mudou. Reabra a conexão.', code: 'ACCOUNT_CHANGED' }); return; }
      if (request.get('Origin') !== options.origin) { response.status(403).json({ error: 'Origem não permitida.' }); return; }
      response.locals.clientId = id;
      next();
    } catch (error) { next(error); }
  });
  app.post('/api/meliponary/diagnosis', rateLimit({ windowMs: 60_000, limit: 5, keyGenerator: (_request, response) => response.locals.clientId as string, standardHeaders: 'draft-8', legacyHeaders: false }), async (_request, response, next) => {
    try {
      if (!options.analysisAvailable || !options.diagnoseMeliponary) { response.status(503).json({ error: 'O diagnóstico inteligente ainda não está disponível.' }); return; }
      response.json(await options.diagnoseMeliponary(response.locals.clientId as string));
    } catch (error) {
      if (error instanceof Error && error.message === 'NO_BOXES') { response.status(400).json({ error: 'Cadastre pelo menos uma caixa antes de gerar o diagnóstico.' }); return; }
      next(error);
    }
  });
  app.use((_request, response) => response.status(404).json({ error: 'Caminho não encontrado.' }));
  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const large = typeof error === 'object' && error !== null && 'type' in error && error.type === 'entity.too.large';
    response.status(large ? 413 : 503).json({ error: large ? 'Foto maior que o limite de 5 MB.' : 'Não foi possível sincronizar agora. As fichas locais foram mantidas.' });
  });
  return app;
}
