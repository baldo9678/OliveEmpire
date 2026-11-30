export interface ApiConfig {
  host: string;
  port: number;
  webOrigin: string;
  sessionTtlHours: number;
  cookieSecure: boolean;
  defaultWorldName: string;
  production: boolean;
  /** Motore servito da questo processo: un'API serve un solo motore (M01-a). */
  engine: 'legacy' | '3.5.22';
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const production = env.NODE_ENV === 'production';
  const secret = env.SESSION_SECRET ?? '';
  if (production && secret.length < 32) throw new Error('SESSION_SECRET mancante o troppo corto in produzione');
  if (production && env.ALLOW_VIRTUAL_CLOCK === 'true') throw new Error('ALLOW_VIRTUAL_CLOCK vietato in produzione');
  return {
    host: env.API_HOST ?? '0.0.0.0',
    port: Number(env.API_PORT ?? 4000),
    webOrigin: env.WEB_ORIGIN ?? 'http://localhost:5173',
    sessionTtlHours: Number(env.SESSION_TTL_HOURS ?? 336),
    cookieSecure: production,
    defaultWorldName: env.DEFAULT_WORLD_NAME || 'Mediterraneo I',
    production,
    engine: env.API_ENGINE === '3.5.22' ? '3.5.22' : 'legacy',
  };
}
