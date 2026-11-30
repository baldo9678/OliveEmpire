import type pg from 'pg';

/**
 * M01-a — Salvaguardie degli ambienti (migrazione v3.5.22).
 *
 * Nessuna operazione di scrittura strutturale (migrazioni, reset, upgrade di catalogo dei mondi, seed) può
 * colpire un database remoto per effetto di un avvio o di una variabile dimenticata: serve un'autorizzazione
 * esplicita che nomina il database. I test girano solo su un database locale il cui nome termina in `_test`.
 * I messaggi non riportano mai credenziali: solo host e nome del database.
 */

/** Versione di motore del codice legacy (v3.5.5 D2). I mondi v3.5.22 non sono elaborati da questo codice. */
export const LEGACY_ENGINE_VERSION = 'legacy';
/** Versione di motore della nuova release; i servizi v3.5.22 la useranno a partire da M01. */
export const V3522_ENGINE_VERSION = '3.5.22';
export type EngineVersion = typeof LEGACY_ENGINE_VERSION | typeof V3522_ENGINE_VERSION;
/** Motore implementato dai servizi di questo pacchetto: default di worker, API e demo. */
export const CODE_ENGINE_VERSION: EngineVersion = LEGACY_ENGINE_VERSION;

const DEFAULT_LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]', 'db'];

export interface DbTarget {
  host: string;
  database: string;
  local: boolean;
}

export class DatabaseGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseGuardError';
  }
}

function localHosts(env: NodeJS.ProcessEnv): string[] {
  const extra = (env.OLIVE_LOCAL_DB_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return [...DEFAULT_LOCAL_HOSTS, ...extra];
}

/** Host e nome del database di una stringa di connessione PostgreSQL. Socket Unix = locale. */
export function describeDatabaseUrl(url: string, env: NodeJS.ProcessEnv = process.env): DbTarget {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DatabaseGuardError('Stringa di connessione al database non interpretabile: operazione rifiutata');
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new DatabaseGuardError(`Protocollo ${parsed.protocol} non ammesso`);
  const socketHost = parsed.searchParams.get('host');
  const host = (parsed.hostname || socketHost || '').toLowerCase();
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) throw new DatabaseGuardError('Nome del database assente nella stringa di connessione: operazione rifiutata');
  const local = host === '' || host.startsWith('/') || localHosts(env).includes(host);
  return { host: host || 'socket-locale', database, local };
}

/** Stringa di connessione del pool (createPool la imposta sempre). */
export function poolConnectionString(pool: pg.Pool): string {
  const cs = (pool as unknown as { options?: { connectionString?: string } }).options?.connectionString;
  if (!cs) throw new DatabaseGuardError('Il pool non espone la stringa di connessione: target del database non verificabile');
  return cs;
}

const label = (t: DbTarget) => `«${t.database}» su ${t.host}`;

/**
 * Migrazioni, seed e upgrade espliciti del catalogo. Database locale: ammesso. Database remoto: solo se
 * `OLIVE_DB_AUTHORIZED` è uguale al nome del database (autorizzazione esplicita e puntuale).
 */
export function assertMayWriteSchema(url: string, operation: string, env: NodeJS.ProcessEnv = process.env): DbTarget {
  const t = describeDatabaseUrl(url, env);
  if (t.local) return t;
  if (env.OLIVE_DB_AUTHORIZED === t.database) return t;
  throw new DatabaseGuardError(
    `Operazione «${operation}» rifiutata sul database remoto ${label(t)}: imposta OLIVE_DB_AUTHORIZED=${t.database} per autorizzarla esplicitamente.`,
  );
}

/**
 * Azzeramento dello schema. Mai con NODE_ENV=production. Database locale: ammesso. Database remoto: servono
 * entrambe le autorizzazioni `OLIVE_DB_AUTHORIZED` e `OLIVE_DB_RESET_AUTHORIZED` uguali al nome del database.
 */
export function assertMayResetSchema(url: string, env: NodeJS.ProcessEnv = process.env): DbTarget {
  if (env.NODE_ENV === 'production') throw new DatabaseGuardError('Reset dello schema vietato con NODE_ENV=production');
  const t = describeDatabaseUrl(url, env);
  if (t.local) return t;
  if (env.OLIVE_DB_AUTHORIZED === t.database && env.OLIVE_DB_RESET_AUTHORIZED === t.database) return t;
  throw new DatabaseGuardError(
    `Reset rifiutato sul database remoto ${label(t)}: richiede OLIVE_DB_AUTHORIZED e OLIVE_DB_RESET_AUTHORIZED uguali a ${t.database}.`,
  );
}

/**
 * Database dei test di integrazione (azzerato a ogni file): solo locale e con nome terminante in `_test`.
 * Nessuna autorizzazione può aggirare questa regola.
 */
export function assertTestDatabase(url: string, env: NodeJS.ProcessEnv = process.env): DbTarget {
  const t = describeDatabaseUrl(url, env);
  if (!t.local) throw new DatabaseGuardError(`TEST_DATABASE_URL punta a un database remoto (${label(t)}): i test lo azzererebbero. Rifiutato.`);
  if (!t.database.endsWith('_test')) {
    throw new DatabaseGuardError(`Il database dei test deve avere un nome che termina in "_test" (trovato ${label(t)}). Rifiutato.`);
  }
  if (env.DATABASE_URL && env.DATABASE_URL === url) {
    throw new DatabaseGuardError('TEST_DATABASE_URL coincide con DATABASE_URL: i test non possono usare il database applicativo.');
  }
  return t;
}
