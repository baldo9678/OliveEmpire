import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS_DIR, assertMayResetSchema, assertMayWriteSchema, assertTestDatabase, describeDatabaseUrl,
} from '@olive/database';

/**
 * M01-a — salvaguardie degli ambienti. Nessuna connessione: si verificano solo le decisioni delle guardie
 * e l'integrità dei file di migrazione già applicati nella baseline legacy (0001–0028, immutabili).
 */

/** Checksum sha256 dei file 0001–0028 al commit a479169 (baseline legacy-baseline-v3.5.5-D2). */
const FROZEN: ReadonlyArray<readonly [string, string]> = [
  ['0001_foundation.sql', 'd7cc319144cb1152a92cec3eba22d59bb3efbfaee4ffbbb0ca7f264a97950a6e'],
  ['0002_agriculture.sql', '80021b69d038ab49a734d2e984ae6495e07f43d434ae6e39995ab069f542ce81'],
  ['0003_water_and_midseason.sql', '445c57ca47ed8fd7fa25939e0809c1bba5ee8115f2d8973aa977a2ad71971cc9'],
  ['0004_industry.sql', '914be83560c49025728d7c1ff5bce3cb9ac02addc4448bc3b7d71a889bf4854c'],
  ['0005_commerce.sql', '79b9091fb0fdf198b02d137d41bd306d48feb96a99401dfb74aa77ec2cba52c2'],
  ['0006_finance.sql', 'e0acf30cd5c7c116cb6bda8030bc3b3d239c9f1940850278328fbbc7142d40f7'],
  ['0007_breadth.sql', 'af184c4c401bb1e74b3552b3e33ff2088c1ef62c3aa9c7e4356819b82b3f4278'],
  ['0008_catalog_v3.sql', '1768d62aeae61dbde4288afd378777d6e4f349dade32b25ed86fdeb208f96933'],
  ['0009_event_cancel.sql', '26d2ad9fa7d370e744f0dec9dd9a797d93a002d8ccb5cd27b41f0ba7caaf8cbc'],
  ['0010_variable_dose.sql', '5fefa4a608cca41d7fde7a50c8eb6c73ed5acd3416b664769ca48d109545752e'],
  ['0011_machine_lifecycle.sql', '22d8a7a1fa2a1ee6521fa1e8e8869c103de970e222ed508be512be64a54e9e19'],
  ['0012_starter_kit.sql', '3af11c9d72a8b5228330e9d2d6a84139273b42ba5214f336d5ecfc39132bac06'],
  ['0013_farm_equipment.sql', '7f5ce9c9067e2e45b9c20ce50e74735b6ac92193b6de02cbe455d9cc5621667f'],
  ['0014_table_olive_containers.sql', '1387d1f290b4f66471dfd2d11484f94bd0d382378cdaf737cdce33ac16e9147d'],
  ['0015_world_balance_upgrades.sql', '1d27b71bf7e34a9646def8e99288b3de5a467dfb7a61eb35ade44fd17a8d3f32'],
  ['0016_table_treatments_do_sv.sql', 'd292d9cc53ac1b251ff9765b08679718157d92e961321def3456996e6b6785d6'],
  ['0017_production_orders.sql', '082e27b1f650fad288e7835046b5a32fe6418a168d233fa3bae5ede4fae17295'],
  ['0018_farmers_conferments.sql', 'cf4b724c67ee9f074b7093a0c9f672cfb74f1c0332b0c8e6ba45373b2d19f421'],
  ['0019_farmer_roster.sql', '992d1f0c2b97224ad3797c87a773f8a29159ef9fdb50a31fe401bae39e7ae278'],
  ['0020_tutorial.sql', 'f8a3d1df2bbf799a4dd16541090471af51fbb5606bd5ac56f5540c460b84a2bb'],
  ['0021_oil_origin.sql', 'ef39dc49be7238ea8e3b171b8a89f5f7bdb1b7cf9129fdb597031054382dea4c'],
  ['0022_credit_line_v353.sql', 'fd6f7126b7fc1ad5f9927d14867872b34323528e18498e645944024c63e47dd3'],
  ['0023_milling_queue_achievements.sql', '38ebbbe910633c59149112397e6b2b0d4e9cb82efc676bab0c66ab62509398c6'],
  ['0024_permanent_world.sql', '86c6ff46d426c2a4b803d69116b71caf631b85288d855afad8cfd4cd21d248c2'],
  ['0025_logistics.sql', 'f54c472d7e19cc94bbc1de4fe967f5acac316e965d6c45a13e4a6c4737e4a0a9'],
  ['0026_machine_lifecycle.sql', '9085b464c8acfdd50a8b347c58936adafba7baa917f64099a6279a2eeaed1e08'],
  ['0027_v355_catalog.sql', '8c525f821665c958e7f8610486f1d9c5109694e5aa9d4ccacbc8b003197fb82b'],
  ['0028_v355_land_market.sql', '12ea08fb986ac82a575963ee727ac20cff512db3f5e81ec8412f6eb849956c64'],
];

const REMOTE = 'postgresql://user:secret@ep-example.eu-central-1.aws.neon.tech/neondb?sslmode=require';

describe('M01-a: classificazione del target database', () => {
  it('riconosce host locali, socket e servizio docker; non espone credenziali', () => {
    expect(describeDatabaseUrl('postgres://postgres@localhost:5432/olive_test', {})).toEqual({ host: 'localhost', database: 'olive_test', local: true });
    expect(describeDatabaseUrl('postgres://postgres@127.0.0.1/x', {}).local).toBe(true);
    expect(describeDatabaseUrl('postgres://olive:olive@db:5432/olive_dev', {}).local).toBe(true);
    expect(describeDatabaseUrl('postgres:///olive_test?host=/var/run/postgresql', {}).local).toBe(true);
    const r = describeDatabaseUrl(REMOTE, {});
    expect(r).toEqual({ host: 'ep-example.eu-central-1.aws.neon.tech', database: 'neondb', local: false });
    expect(JSON.stringify(r)).not.toContain('secret');
  });
  it('host locali aggiuntivi solo per configurazione esplicita', () => {
    expect(describeDatabaseUrl('postgres://u@pg-dev/x', {}).local).toBe(false);
    expect(describeDatabaseUrl('postgres://u@pg-dev/x', { OLIVE_LOCAL_DB_HOSTS: 'pg-dev' }).local).toBe(true);
  });
  it('rifiuta stringhe non interpretabili o senza nome database', () => {
    expect(() => describeDatabaseUrl('non-una-url', {})).toThrow(/non interpretabile/);
    expect(() => describeDatabaseUrl('mysql://u@localhost/x', {})).toThrow(/Protocollo/);
    expect(() => describeDatabaseUrl('postgres://u@localhost', {})).toThrow(/Nome del database/);
  });
});

describe('M01-a: autorizzazioni di scrittura strutturale', () => {
  it('migrazioni: locale ammesso, remoto solo con OLIVE_DB_AUTHORIZED uguale al nome del database', () => {
    expect(() => assertMayWriteSchema('postgres://u@localhost/olive_dev', 'Migrazione', {})).not.toThrow();
    expect(() => assertMayWriteSchema(REMOTE, 'Migrazione', {})).toThrow(/OLIVE_DB_AUTHORIZED=neondb/);
    expect(() => assertMayWriteSchema(REMOTE, 'Migrazione', { OLIVE_DB_AUTHORIZED: 'altro' })).toThrow();
    expect(() => assertMayWriteSchema(REMOTE, 'Migrazione', { OLIVE_DB_AUTHORIZED: 'neondb' })).not.toThrow();
  });
  it('il messaggio di rifiuto non contiene la password', () => {
    try { assertMayWriteSchema(REMOTE, 'Migrazione', {}); } catch (e) { expect((e as Error).message).not.toContain('secret'); }
  });
  it('reset: mai in produzione; remoto solo con doppia autorizzazione', () => {
    expect(() => assertMayResetSchema('postgres://u@localhost/x', { NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertMayResetSchema('postgres://u@localhost/x', {})).not.toThrow();
    expect(() => assertMayResetSchema(REMOTE, { OLIVE_DB_AUTHORIZED: 'neondb' })).toThrow(/OLIVE_DB_RESET_AUTHORIZED/);
    expect(() => assertMayResetSchema(REMOTE, { OLIVE_DB_AUTHORIZED: 'neondb', OLIVE_DB_RESET_AUTHORIZED: 'neondb' })).not.toThrow();
  });
  it('database di test: solo locale, nome *_test, mai uguale a DATABASE_URL, nessuna deroga', () => {
    expect(() => assertTestDatabase('postgres://postgres@localhost:55432/olive_test', {})).not.toThrow();
    expect(() => assertTestDatabase(REMOTE, { OLIVE_DB_AUTHORIZED: 'neondb', OLIVE_DB_RESET_AUTHORIZED: 'neondb' })).toThrow(/remoto/);
    expect(() => assertTestDatabase('postgres://postgres@localhost/olive_dev', {})).toThrow(/_test/);
    const u = 'postgres://postgres@localhost/olive_test';
    expect(() => assertTestDatabase(u, { DATABASE_URL: u })).toThrow(/coincide/);
  });
});

describe('M01-a: integrità delle migrazioni', () => {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  it('le migrazioni 0001–0028 della baseline legacy sono immutate', () => {
    for (const [name, sum] of FROZEN) {
      expect(createHash('sha256').update(readFileSync(join(MIGRATIONS_DIR, name), 'utf8')).digest('hex'), name).toBe(sum);
    }
  });
  it('numerazione contigua e la sola aggiunta successiva è additiva (0029 engine_version)', () => {
    files.forEach((f, i) => expect(f.slice(0, 4)).toBe(String(i + 1).padStart(4, '0')));
    expect(files.slice(0, 28)).toEqual(FROZEN.map(([n]) => n));
    const m29 = readFileSync(join(MIGRATIONS_DIR, '0029_engine_version.sql'), 'utf8');
    expect(m29).toMatch(/ADD COLUMN engine_version text NOT NULL DEFAULT 'legacy'/);
    expect(m29).not.toMatch(/\b(DROP|TRUNCATE|DELETE)\b/i);
  });
});
