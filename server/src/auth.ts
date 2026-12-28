import { betterAuth } from 'better-auth';
import type { Pool } from 'pg';
import type { Config } from './config.js';

export function createAuth(pool: Pool, config: Pick<Config, 'APP_ORIGIN' | 'BETTER_AUTH_SECRET' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'NODE_ENV'>) {
  return betterAuth({
    appName: 'Abelha Foto',
    baseURL: config.APP_ORIGIN,
    basePath: '/api/auth',
    secret: config.BETTER_AUTH_SECRET,
    database: pool,
    trustedOrigins: [config.APP_ORIGIN],
    emailAndPassword: { enabled: false },
    socialProviders: config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET ? {
      google: {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        prompt: 'select_account',
        includeGrantedScopes: false,
      },
    } : {},
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    account: { accountLinking: { enabled: false } },
    advanced: { useSecureCookies: config.NODE_ENV === 'production' },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 30 },
    logger: { disabled: true },
  });
}
export type Auth = ReturnType<typeof createAuth>;
