import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GEMINI_API_KEY: z.string().min(10).optional(),
  GEMINI_VISION_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  ANALYSIS_ENABLED: z.enum(['true', 'false']).default('false'),
  ANALYSIS_DAILY_LIMIT: z.coerce.number().int().min(1).max(500).default(50),
  S3_ENDPOINT: z.string().url(),
  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().default('auto'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.string().default('production'),
});
export type Config = z.infer<typeof schema>;
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error(`Variáveis ausentes ou inválidas: ${result.error.issues.map(issue => issue.path.join('.')).join(', ')}`);
  if (new URL(result.data.APP_ORIGIN).origin !== result.data.APP_ORIGIN) throw new Error('APP_ORIGIN deve conter somente a origem, sem barra final.');
  if (result.data.NODE_ENV === 'production' && !result.data.APP_ORIGIN.startsWith('https://')) throw new Error('APP_ORIGIN precisa de HTTPS em produção.');
  return result.data;
}
