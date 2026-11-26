import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DomainError, type UserDto } from '@olive/shared';
import { maybeOne, one, withTx, type Queryable } from '../db';
import type pg from 'pg';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Hash fittizio per uniformare i tempi quando l'email non esiste (anti user-enumeration). */
let dummyHash: Promise<string> | null = null;

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
  status: string;
}

export async function currentPlan(q: Queryable, userId: string, now: Date): Promise<'base' | 'premium'> {
  const r = await maybeOne<{ plan: 'premium' }>(
    q,
    `SELECT plan FROM subscriptions WHERE user_id = $1 AND plan = 'premium'
       AND valid_from <= $2 AND (valid_until IS NULL OR valid_until > $2) LIMIT 1`,
    [userId, now],
  );
  return r ? 'premium' : 'base';
}

async function toDto(q: Queryable, u: UserRow, now: Date): Promise<UserDto> {
  return { id: u.id, email: u.email, displayName: u.display_name, timezone: u.timezone, plan: await currentPlan(q, u.id, now) };
}

export async function registerUser(
  pool: pg.Pool,
  input: { email: string; password: string; displayName: string; timezone: string },
  now: Date,
): Promise<UserDto> {
  if (!isValidTimezone(input.timezone)) throw new DomainError('VALIDATION_ERROR', 'Fuso orario non valido');
  const passwordHash = await hashPassword(input.password);
  return withTx(pool, async (tx) => {
    const exists = await maybeOne(tx, 'SELECT 1 FROM users WHERE email = $1', [input.email]);
    if (exists) throw new DomainError('EMAIL_TAKEN', 'Email già registrata');
    const u = await one<UserRow>(
      tx,
      `INSERT INTO users(auth_subject, email, display_name, timezone) VALUES ($1,$2,$3,$4)
       RETURNING id, email, display_name, timezone, status`,
      [`local:${input.email}`, input.email, input.displayName, input.timezone],
    ).catch((e: { code?: string }) => {
      if (e.code === '23505') throw new DomainError('EMAIL_TAKEN', 'Email già registrata');
      throw e;
    });
    await tx.query('INSERT INTO user_credentials(user_id, password_hash) VALUES ($1,$2)', [u.id, passwordHash]);
    return toDto(tx, u, now);
  });
}

export interface SessionIssued {
  token: string;
  expiresAt: Date;
  user: UserDto;
}

export async function login(
  pool: pg.Pool,
  input: { email: string; password: string; userAgent?: string; ip?: string },
  opts: { now: Date; ttlHours: number },
): Promise<SessionIssued> {
  const row = await maybeOne<UserRow & { password_hash: string }>(
    pool,
    `SELECT u.id, u.email, u.display_name, u.timezone, u.status, c.password_hash
       FROM users u JOIN user_credentials c ON c.user_id = u.id WHERE u.email = $1`,
    [input.email],
  );
  if (!row) {
    dummyHash ??= hashPassword('dummy-password-for-timing');
    await verifyPassword(input.password, await dummyHash);
    throw new DomainError('INVALID_CREDENTIALS', 'Credenziali non valide');
  }
  if (!(await verifyPassword(input.password, row.password_hash)) || row.status !== 'active') {
    throw new DomainError('INVALID_CREDENTIALS', 'Credenziali non valide');
  }
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(opts.now.getTime() + opts.ttlHours * 3600_000);
  await pool.query(
    `INSERT INTO sessions(user_id, token_hash, created_at, expires_at, user_agent, ip) VALUES ($1,$2,$3,$4,$5,$6)`,
    [row.id, sha256(token), opts.now, expiresAt, input.userAgent?.slice(0, 300) ?? null, input.ip ?? null],
  );
  return { token, expiresAt, user: await toDto(pool, row, opts.now) };
}

/** Verifica server-side del token di sessione. Il client non è mai fonte di identità. */
export async function authenticate(q: Queryable, token: string, now: Date): Promise<UserDto | null> {
  if (!token || token.length > 200) return null;
  const u = await maybeOne<UserRow>(
    q,
    `SELECT u.id, u.email, u.display_name, u.timezone, u.status
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND u.status = 'active'`,
    [sha256(token), now],
  );
  return u ? toDto(q, u, now) : null;
}

export async function logout(q: Queryable, token: string, now: Date): Promise<void> {
  await q.query('UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL', [sha256(token), now]);
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('it-IT', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
