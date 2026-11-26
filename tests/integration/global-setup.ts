import pg from 'pg';
import { TEST_DB } from './helpers';

/** Verifica che il database di test sia raggiungibile prima di eseguire i test. */
export default async function setup(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_DB });
  try {
    await client.connect();
    await client.query('SELECT 1');
  } catch (e) {
    throw new Error(`Database di test non raggiungibile (${TEST_DB}): ${(e as Error).message}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}
