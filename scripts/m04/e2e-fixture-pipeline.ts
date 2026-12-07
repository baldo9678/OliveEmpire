/**
 * M04-S04/S06 — FIXTURE DI SVILUPPO per l'e2e in browser (mai produzione, mai Neon): su database LOCALE *_dev
 * prepara lo stato della filiera per l'azienda indicata, retrodatando gli eventi entro l'annata corrente perché il
 * mondo di sviluppo usa l'orologio reale. Tutto è marcato `fixture`:
 *   capital  — apporto di capitale di prova (conto 3000) per acquistare FR1 e un secondo inox;
 *   olives   — lotti freschi di prova (Nocellara: grandi verdi, medie invaiate, olio) conferiti in coda a T−30 h,
 *              campagna DO sulle grandi a T−24 h, eventi drenati fino ad ora (lavori e campagna completati).
 *   eol      — (M04-S07/S08) storia d'uso pregressa: crivellatrice al 99,99% della vita strutturale, poi 2.000 kg di olive
 *              medie e 1.500 kg da olio conferiti a T−30 h: il lavoro CR si divide, la macchina va a fine vita.
 *   oil      — (M05) 2.500 L di olio di prova nel primo serbatoio inox della sede.
 *   deliver  — (M05) consegna anticipata di prova degli ordini di packaging in transito (scadenza dell'evento portata ad ora).
 *   finish   — (M05, 3.5.22.5) fine anticipata di prova dei confezionamenti in corso (fine lavoro portata ad ora), poi drena.
 *   drain    — elabora gli eventi già dovuti (es. pulizia autorizzata, che non ha durata).
 *   return   — (M05, P0-20) obbligo di reso di prova sul primo IBC vuoto, come lo creerà il contratto di vendita (M06).
 *   fresh    — (M06) 3.000 kg di olive fresche da olio di prova nel campo del distretto dello starter.
 *   contracts — (M06) arrivo anticipato di prova dei contratti P2P in viaggio (evento di consegna portato ad ora), poi drena.
 *   auctions — (M06-S03) chiusura anticipata di prova delle aste in corso dell'azienda venditrice (scadenza portata ad ora), poi drena.
 *   packaged — (M07) FIXTURE DI TEST: 600 bottiglie da 1 L di olio EVO Nocellara confezionato (referenza del registro) nel deposito del distretto starter.
 *   site — (3.5.22.9) acquisto di una sede pronta di livello 1 nel distretto dello starter (servizio reale).
 *   retail_complete — (3.5.22.9) FIXTURE DI TEST: completamento immediato del cantiere del centro vendita (la durata reale è 12 h).
 *   retail_stock — (3.5.22.9) FIXTURE DI TEST: 1.200 bottiglie PK06 nel magazzino della prima sede.
 *   b2b — (M07-S02) FIXTURE DI TEST: due clienti e due offerte B2B (`origin = 'test_fixture'`) sulla referenza del lotto `packaged`.
 *   revenue — (M08-S03) FIXTURE DI TEST: ricavi dell'annata 150.000 € (flusso operativo documentato per il DSCR).
 *   withdraw — (M08-S03) FIXTURE DI TEST: prelievo dei soci pari alla liquidità libera (rate non pagabili).
 *   (la modalità `loan` del M08-S02, con approvazione `test_fixture`, è eliminata: i finanziamenti nascono solo dalle regole)
 *   supplier — (P0-13) consegna anticipata di prova degli ordini di concimi e fitofarmaci in arrivo, poi drena.
 *   DATABASE_URL=postgres://postgres@localhost:55432/olive_m04c_dev npx tsx scripts/m04/e2e-fixture-pipeline.ts capital|olives|eol|oil|deliver|finish|drain|return|fresh|contracts|supplier|auctions|packaged|b2b|site|retail_complete|retail_stock|revenue|withdraw EMAIL
 */
import { createPool, describeDatabaseUrl, drainDue, one, postEntry, requireEnv, v3522, V3522_ENGINE_VERSION, withTx } from '@olive/database';

async function main() {
  const url = requireEnv('DATABASE_URL'); const info = describeDatabaseUrl(url);
  if (!info.local || !/_dev$/.test(info.database)) throw new Error(`Rifiutato: ${info.host}/${info.database} non è un database locale di sviluppo`);
  const [mode, email] = process.argv.slice(2);
  const pool = createPool(url, 4);
  const c = await one<{ company_id: string; world_id: string; user_id: string }>(pool, `SELECT m.company_id, co.world_id, u.id AS user_id FROM users u JOIN company_members m ON m.user_id = u.id JOIN companies co ON co.id = m.company_id WHERE u.email = $1`, [email]);
  // Stesso orologio dell'API di prova (VIRTUAL_CLOCK_OFFSET_H con ALLOW_VIRTUAL_CLOCK=true): su un mondo appena creato
  // le date retrodatate della fixture restano successive alla creazione del mondo.
  const off = process.env.ALLOW_VIRTUAL_CLOCK === 'true' ? Number(process.env.VIRTUAL_CLOCK_OFFSET_H ?? 0) : 0;
  const H = 3_600_000; const now = new Date(Date.now() + off * H); const at = (h: number) => new Date(now.getTime() - h * H);
  if (mode === 'capital') {
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-fixture-capital:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE E2E: apporto di capitale di prova', lines: [{ accountCode: '1000', debit: '200000.00' }, { accountCode: '3000', credit: '200000.00' }] }));
    console.log('capital ok');
  } else if (mode === 'olives') {
    const s = await one<v3522.SiteRow>(pool, `SELECT * FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at LIMIT 1`, [c.company_id]);
    const drain = async (t: Date) => { for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now: t, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; } };
    const lots: Array<[string, number, 'green' | 'turning', 'early' | 'optimal']> = [['table_large', 2400, 'green', 'early'], ['table_medium', 2000, 'turning', 'optimal'], ['oil', 1500, 'turning', 'optimal']];
    for (const [category, kg, table, oil] of lots) {
      await withTx(pool, async (tx) => {
        const w = await v3522.loadWorldV3522(tx, c.world_id);
        const id = await v3522.insertFreshLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, districtId: s.district_id, cultivar: 'Nocellara', category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table, oil }, at: at(30) });
        await v3522.enqueueFreshLot(tx, w, s, id, at(30));
      });
    }
    await drain(at(25));
    const r = await v3522.startCampaign(pool, { worldId: c.world_id, companyId: c.company_id, userId: c.user_id, request: { siteId: s.id, method: 'DO', cultivar: 'Nocellara', calibre: 'large', tankCount: 1 }, idempotencyKey: `e2e-fixture-do-${c.company_id}`, now: at(24) });
    await drain(now);
    console.log('olives ok', JSON.stringify(r).slice(0, 200));
  } else if (mode === 'eol') {
    const s = await one<v3522.SiteRow>(pool, `SELECT * FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at LIMIT 1`, [c.company_id]);
    const life = await withTx(pool, async (tx) => (await v3522.loadWorldV3522(tx, c.world_id)).reg.param<number>('industry.machines.CR.life_work_h'));
    await pool.query(`UPDATE ind_assets SET structural_used_h = $2, work_h = $2 WHERE site_id = $1 AND kind = 'machine' AND family = 'CR'`, [s.id, (life * 0.9999).toFixed(4)]);
    for (const [category, kg] of [['table_medium', 2000], ['oil', 1500]] as const) {
      await withTx(pool, async (tx) => {
        const w = await v3522.loadWorldV3522(tx, c.world_id);
        const id = await v3522.insertFreshLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, districtId: s.district_id, cultivar: 'Nocellara', category, kg, bookValueEur: (kg * 0.5).toFixed(2), quality: 90, health: 0.95, maturity: { table: 'turning', oil: 'optimal' }, at: at(30) });
        await v3522.enqueueFreshLot(tx, w, s, id, at(30));
      });
    }
    for (let i = 0; i < 60; i++) { const r = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (r.processed === 0) break; }
    console.log('eol ok');
  } else if (mode === 'oil') {
    const loc = await one<{ id: string }>(pool, `SELECT st.id FROM storage_locations st JOIN ind_assets a ON a.id = st.asset_ref JOIN ind_sites s ON s.id = a.site_id WHERE s.company_id = $1 AND st.type = 'inox_tank' ORDER BY a.acquired_at LIMIT 1`, [c.company_id]);
    await withTx(pool, (tx) => v3522.insertOilLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, locationId: loc.id, cultivar: 'Nocellara', liters: 2500, bookValueEur: '7500.00',
      analysis: { phenols: 300, oleic: 72, linoleic: 9, palmitic: 13, fruity: 6, bitter: 3, pungent: 3, acidity: 0.2, pv: 6, k232: 1.8, k270: 0.12, deltaK: 0.003, defects: 0, retentionPhenols: 0.9, retentionAroma: 0.9, harmony: 0.9, oxidation: 0.1 }, at: now }));
    console.log('oil ok');
  } else if (mode === 'deliver') {
    const r = await pool.query(`UPDATE scheduled_events e SET execute_at = $2 FROM pkg_orders o WHERE e.type = 'PKG_ORDER_DELIVERY' AND e.payload->>'orderId' = o.id::text AND o.company_id = $1 AND o.status = 'in_transit' AND e.execute_at > $2`, [c.company_id, now]);
    await pool.query(`UPDATE pkg_orders SET deliver_at = $2 WHERE company_id = $1 AND status = 'in_transit'`, [c.company_id, now]);
    for (let i = 0; i < 60; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    console.log('deliver ok', r.rowCount);
  } else if (mode === 'finish' || mode === 'drain') {
    if (mode === 'finish') {
      const jobs = await pool.query<{ id: string }>(`UPDATE ind_jobs SET end_at = $2 WHERE company_id = $1 AND kind = 'pack' AND status = 'running' AND end_at > $2 RETURNING id`, [c.company_id, now]);
      for (const j of jobs.rows) await pool.query(`UPDATE scheduled_events SET execute_at = $2 WHERE type = 'IND_JOB_COMPLETE' AND idempotency_key = $1 AND status = 'pending'`, [`ind-job:${j.id}`, now]);
      console.log('finish', jobs.rowCount);
    }
    for (let i = 0; i < 2000; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    console.log(`${mode} ok`);
  } else if (mode === 'return') {
    const ctr = await one<{ id: string }>(pool, `SELECT id FROM pkg_containers WHERE company_id = $1 AND status = 'empty' ORDER BY serial LIMIT 1`, [c.company_id]);
    const r = await withTx(pool, (tx) => v3522.registerContainerReturn(tx, { worldId: c.world_id, companyId: c.company_id, containerId: ctr.id, counterpartyKind: 'NPC', counterpartyRef: 'FIXTURE-distributore', counterpartyDistrict: 'IT-NOCELLARA-03', freightPayer: 'counterparty', dueAt: now, sourceRef: `e2e-fixture-return:${ctr.id}`, at: now }));
    console.log('return ok', r.slotAt);
  } else if (mode === 'fresh') {
    const d = await one<{ district_id: string }>(pool, 'SELECT district_id FROM agri_plots WHERE company_id = $1 ORDER BY acquired_at LIMIT 1', [c.company_id]);
    const id = await withTx(pool, (tx) => v3522.insertFreshLotForTest(tx, { worldId: c.world_id, companyId: c.company_id, districtId: d.district_id, cultivar: 'Nocellara', category: 'oil', kg: 3000, bookValueEur: '1500.00', quality: 90, health: 0.95, maturity: { table: 'turning', oil: 'optimal' }, at: now }));
    console.log('fresh ok', id, d.district_id);
  } else if (mode === 'contracts') {
    for (let i = 0; i < 60; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    const r = await pool.query(`UPDATE scheduled_events e SET execute_at = $2 FROM mkt_contracts m WHERE e.type = 'CONTRACT_DELIVERY' AND e.idempotency_key = 'mkt-deliver:' || m.id::text AND m.buyer_company_id = $1 AND m.status = 'in_transit' AND e.status = 'pending'`, [c.company_id, now]);
    await pool.query(`UPDATE mkt_contracts SET arrive_at = $2 WHERE buyer_company_id = $1 AND status = 'in_transit'`, [c.company_id, now]);
    for (let i = 0; i < 60; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    console.log('contracts ok', r.rowCount);
  } else if (mode === 'supplier') {
    const r = await pool.query(`UPDATE scheduled_events e SET execute_at = $2 FROM agri_material_orders o WHERE e.type = 'AGRI_MATERIAL_DELIVERY' AND e.payload->>'orderId' = o.id::text AND o.company_id = $1 AND o.status <> 'delivered' AND e.status = 'pending' AND e.execute_at > $2`, [c.company_id, now]);
    await pool.query(`UPDATE agri_material_orders SET deliver_at = $2 WHERE company_id = $1 AND status <> 'delivered' AND deliver_at > $2`, [c.company_id, now]);
    for (let i = 0; i < 60; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    console.log('supplier ok', r.rowCount);
  } else if (mode === 'auctions') {
    const r = await pool.query(`UPDATE scheduled_events e SET execute_at = $2 FROM mkt_auctions a WHERE e.type = 'AUCTION_CLOSE' AND e.payload->>'auctionId' = a.id::text AND a.seller_company_id = $1 AND a.status = 'active' AND e.status = 'pending'`, [c.company_id, now]);
    await pool.query(`UPDATE mkt_auctions SET ends_at = greatest(published_at + interval '1 second', $2) WHERE seller_company_id = $1 AND status = 'active'`, [c.company_id, now]);
    for (let i = 0; i < 60; i++) { const d = await drainDue(pool, v3522.handlersV3522({}), { workerId: 'e2e-fixture', now, leaseSeconds: 60, engineVersion: V3522_ENGINE_VERSION }); if (d.processed === 0) break; }
    console.log('auctions ok', r.rowCount);
  } else if (mode === 'packaged') {
    const d = await one<{ d: string }>(pool, 'SELECT district_id AS d FROM agri_plots WHERE company_id = $1 ORDER BY acquired_at LIMIT 1', [c.company_id]);
    const id = await withTx(pool, async (tx) => {
      const loc = await v3522.ensureLocation(tx, c.world_id, c.company_id, d.d, 'agri_depot');
      return (await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','kg',600,2400,88,$4,0,$4,'Nocellara',1,$5) RETURNING id`, [c.world_id, c.company_id, loc, now, JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units: 600, cls: 'EVO', pack: true, fixture: 'FIXTURE DI TEST' })])).id;
    });
    console.log('packaged ok', id);
  } else if (mode === 'b2b') {
    const d = await one<{ d: string }>(pool, 'SELECT district_id AS d FROM agri_plots WHERE company_id = $1 ORDER BY acquired_at LIMIT 1', [c.company_id]);
    // Bacino del distretto generato dal servizio reale (P0-15) prima di copiarne i fabbisogni.
    await withTx(pool, async (tx) => v3522.ensureDistrictPool(tx, await v3522.loadWorldV3522(tx, c.world_id), d.d, now));
    for (const [type, units, q] of [['GDO', 400, 85], ['Grossista', 150, null]] as const) {
      // Fabbisogno annuo del cliente fixture: copiato da un cliente generato dal bacino (stessa tipologia e taglia, dal registro).
      const cu = await one<{ id: string }>(pool, `INSERT INTO com_customers(world_id, district_id, customer_type, size_class, origin, oil_l_annata, table_kg_annata)
        SELECT $1,$2,$3,'medium','test_fixture', oil_l_annata, table_kg_annata FROM com_customers
         WHERE world_id = $1 AND customer_type = $3 AND size_class = 'medium' AND origin = 'world_seed' LIMIT 1 RETURNING id`, [c.world_id, d.d, type]);
      await pool.query(`INSERT INTO com_b2b_orders(world_id, company_id, customer_id, channel, reference_key, units, unit_price_eur, q_min, offered_at, due_at, origin)
        VALUES ($1,$2,$3,$4,'Nocellara|IM|olio GDO|IM|PK06',$5,'6.5000',$6,$7,$8,'test_fixture')`, [c.world_id, c.company_id, cu.id, type === 'GDO' ? 'GDO' : 'distributore', units, q, now, new Date(now.getTime() + 72 * H)]);
    }
    console.log('b2b ok');
  } else if (mode === 'site') {
    const d = await one<{ d: string }>(pool, 'SELECT district_id AS d FROM agri_plots WHERE company_id = $1 ORDER BY acquired_at LIMIT 1', [c.company_id]);
    const r = await v3522.buySite(pool, { worldId: c.world_id, companyId: c.company_id, userId: c.user_id, districtId: d.d, level: 1, idempotencyKey: `e2e-site-${c.company_id}`, now });
    console.log('site ok', JSON.stringify(r));
  } else if (mode === 'revenue') { // M08-S03 FIXTURE DI TEST: ricavi documentati dell'annata (flusso operativo per il DSCR)
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-fixture-revenue:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE DI TEST e2e: ricavi dell’annata', lines: [{ accountCode: '1000', debit: '150000.00' }, { accountCode: '4200', credit: '150000.00' }] }));
    console.log('revenue ok');
  } else if (mode === 'withdraw') { // M08-S03 FIXTURE DI TEST: prelievo dei soci che azzera la liquidità libera (rate non pagabili)
    const f = await one<{ f: string }>(pool, `SELECT ((SELECT balance FROM accounts WHERE company_id = $1 AND code = '1000') - (SELECT coalesce(sum(amount),0) FROM cash_reservations WHERE company_id = $1 AND state = 'active') - 1)::text AS f`, [c.company_id]);
    await withTx(pool, (tx) => postEntry(tx, { companyId: c.company_id, eventId: `e2e-fixture-withdraw:${c.company_id}`, postingKey: 'fixture', effectiveAt: now, description: 'FIXTURE DI TEST e2e: prelievo dei soci', lines: [{ accountCode: '3000', debit: Number(f.f).toFixed(2) }, { accountCode: '1000', credit: Number(f.f).toFixed(2) }] }));
    console.log('withdraw ok', f.f);
  } else if (mode === 'retail_complete') {
    const ce = await one<{ id: string }>(pool, `SELECT id FROM com_retail_centers WHERE company_id = $1 AND status = 'building' ORDER BY started_at LIMIT 1`, [c.company_id]);
    await withTx(pool, (tx) => v3522.completeRetailBuild(tx, ce.id, now));
    console.log('retail_complete ok', ce.id);
  } else if (mode === 'retail_stock') {
    const s = await one<{ id: string }>(pool, `SELECT id FROM ind_sites WHERE company_id = $1 AND status = 'active' ORDER BY acquired_at LIMIT 1`, [c.company_id]);
    const id = await withTx(pool, async (tx) => {
      const loc = await v3522.siteWarehouseLocation(tx, s.id);
      const l = await one<{ id: string }>(tx, `INSERT INTO inventory_lots(world_id, company_id, location_id, product_code, category_code, unit, quantity, book_value, quality_score, last_quality_at, decay_per_hour, produced_at, cultivar_code, harvest_season, attributes)
        VALUES ($1,$2,$3,'OIL','EVO','kg',1200,4800,88,$4,0,$4,'Nocellara',1,$5) RETURNING id`, [c.world_id, c.company_id, loc, now, JSON.stringify({ reference: 'Nocellara|IM|olio GDO|IM|PK06', formatId: 'PK06', netPerUnit: 1, units: 1200, cls: 'EVO', pack: true, fixture: 'FIXTURE DI TEST' })]);
      await tx.query(`INSERT INTO stock_movements(world_id, company_id, event_id, lot_id, movement_type, quantity, value, quality_at, created_at) VALUES ($1,$2,$3,$4,'produce',1200,4800,88,$5)`, [c.world_id, c.company_id, `e2e-fixture:lot:${l.id}`, l.id, now]);
      return l.id;
    });
    console.log('retail_stock ok', id);
  } else throw new Error('modo: capital|olives|eol|oil|deliver|finish|drain|return|fresh|contracts|supplier|auctions|packaged|b2b|site|retail_complete|retail_stock');
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
