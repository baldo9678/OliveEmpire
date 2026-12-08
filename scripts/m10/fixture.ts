/**
 * M10-S01 — FIXTURE DI PROVA per la verifica in browser su un database isolato (mai in produzione).
 * La generazione delle commesse è bloccata (P0-12, P0-24, P0-09): per mostrare OE-034/OE-035 si crea una commessa
 * `test_fixture` dichiarata, si chiude l'asta invocando il gestore dell'evento all'istante di chiusura (al posto
 * dell'attesa di 12 h reali) e si apporta un lotto di olio confezionato nel magazzino della sede di un socio.
 * Uso: DATABASE_URL=… npx tsx scripts/m10/fixture.ts contract "MONDO"
 *      DATABASE_URL=… npx tsx scripts/m10/fixture.ts fail <contractId>
 *      DATABASE_URL=… npx tsx scripts/m10/fixture.ts award <contractId>
 *      DATABASE_URL=… npx tsx scripts/m10/fixture.ts lot <companyId> <siteId> <bottles>
 */
import pg from 'pg';
import { one, postEntry, v3522, withTx } from '@olive/database';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const [cmd, a1, a2, a3] = process.argv.slice(2);
const offsetH = Number(process.env.VIRTUAL_CLOCK_OFFSET_H ?? 0);
const now = () => new Date(Date.now() + offsetH * 3_600_000);
void (async () => {
  if (cmd === 'contract') {
    const w = await one<{ id: string }>(pool, 'SELECT id FROM worlds WHERE name = $1', [a1]);
    const r = await withTx(pool, (tx) => v3522.createFixtureContract(tx, { worldId: w.id, marker: 'test_fixture', cultivar: 'Nocellara', league: 1, product: 'OIL', kind: 'pack', formatId: 'PK06',
      minQ: 80, unitSize: '600', unitLabel: 'pallet', units: 2, vbaseEur: '20000.00', reserveDiscount: 0.03, now: now() })); // scadenza P0-24: 72 h dall'aggiudicazione
    console.log(JSON.stringify(r));
  } else if (cmd === 'award') {
    const c = await one<{ e: Date }>(pool, 'SELECT auction_ends_at AS e FROM cons_contracts WHERE id = $1', [a1]);
    console.log(JSON.stringify({ result: await withTx(pool, (tx) => v3522.closeConsortiumAuction(tx, a1!, c.e)) }));
  } else if (cmd === 'fail') {
    // FIXTURE DI PROVA: gestore dell'evento di scadenza invocato all'istante di scadenza (al posto dell'attesa di 72 h reali)
    const c = await one<{ d: Date }>(pool, 'SELECT deadline_at AS d FROM cons_contracts WHERE id = $1', [a1]);
    console.log(JSON.stringify({ result: await withTx(pool, (tx) => v3522.consortiumContractDeadline(tx, a1!, c.d)) }));
  } else if (cmd === 'lot') {
    const id = await withTx(pool, async (tx) => {
      const w = await one<{ world_id: string }>(tx, 'SELECT world_id FROM companies WHERE id = $1', [a1]);
      const loc = await v3522.siteWarehouseLocation(tx, a2!); const n = Number(a3);
      const lot = (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','kg',$4,$5,88,$6,0,$6,'Nocellara',1,$7) RETURNING id`, [w.world_id, a1, loc, n, n * 4, now(), JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units: n, cls: 'EVO', pack: true, fixture: 'test_fixture' })])).id;
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',$5,$6,88,$7)`, [w.world_id, a1, `test-fixture:lot:${lot}`, lot, n, n * 4, now()]);
      await postEntry(tx, { companyId: a1!, eventId: `test-fixture:lot-value:${lot}`, postingKey: 'fixture', effectiveAt: now(), description: 'FIXTURE DI PROVA: apporto in natura', lines: [{ accountCode: '1200', debit: (n * 4).toFixed(2) }, { accountCode: '3000', credit: (n * 4).toFixed(2) }] });
      return lot;
    });
    console.log(JSON.stringify({ lotId: id }));
  } else throw new Error('Comando sconosciuto');
  await pool.end();
})();
