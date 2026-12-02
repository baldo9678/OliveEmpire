-- Decisioni del proprietario 2026-12-02 (recepite nella 3.5.22.7):
-- 1. Conti 4950 Plusvalenze e 5950 Minusvalenze da cessione cespiti; 5600 resta solo per gli ammortamenti.
-- 2. Sottoregistro dei debiti verso fornitori, riconciliato con il conto 2000 (nessun nuovo sottoconto): ogni obbligazione
--    ha origine, importo iniziale e residuo, apertura, scadenza (solo se prevista), pagamenti e stato. Nessuna nuova
--    scadenza, interesse o penalità: le obbligazioni operative non hanno scadenza e si saldano su richiesta.
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, x.code, x.type::account_type, x.name
  FROM companies c JOIN worlds w ON w.id = c.world_id
 CROSS JOIN (VALUES ('4950','revenue','Plusvalenze da cessione cespiti'), ('5950','expense','Minusvalenze da cessione cespiti')) AS x(code, type, name)
 WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;

CREATE TABLE v3522_supplier_payables (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  origin        text NOT NULL CHECK (origin IN ('trade_credit','agri_maintenance','industry_maintenance','lease_rent','backfill_unclassified')),
  source_ref    text NOT NULL,
  description   text NOT NULL,
  initial_eur   numeric(18,2) NOT NULL CHECK (initial_eur > 0),
  residual_eur  numeric(18,2) NOT NULL CHECK (residual_eur >= 0 AND residual_eur <= initial_eur),
  opened_at     timestamptz NOT NULL,
  due_at        timestamptz,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled')),
  overdue       boolean NOT NULL DEFAULT false,
  UNIQUE (company_id, origin, source_ref),
  CHECK ((status = 'settled') = (residual_eur = 0)),
  CHECK (origin = 'trade_credit' OR due_at IS NULL),   -- nessuna nuova scadenza per i debiti operativi
  CHECK (NOT overdue OR origin = 'trade_credit')
);
CREATE INDEX v3522_supplier_payables_open ON v3522_supplier_payables(company_id, status) WHERE status = 'open';
CREATE TRIGGER v3522_supplier_payables_engine BEFORE INSERT ON v3522_supplier_payables FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

CREATE TABLE v3522_supplier_payable_payments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payable_id  uuid NOT NULL REFERENCES v3522_supplier_payables(id),
  amount_eur  numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  paid_at     timestamptz NOT NULL,
  how         text NOT NULL CHECK (how IN ('due','early','manual')),
  posting_ref text NOT NULL UNIQUE
);

-- collegamento degli impegni di credito commerciale al sottoregistro
ALTER TABLE supplier_credit_commitments ADD COLUMN payable_id uuid REFERENCES v3522_supplier_payables(id);

-- recupero dei saldi esistenti (solo mondi 3.5.22): debiti di credito commerciale aperti dagli impegni, resto non classificato
INSERT INTO v3522_supplier_payables(world_id, company_id, origin, source_ref, description, initial_eur, residual_eur, opened_at, due_at, overdue)
SELECT c.world_id, c.company_id, 'trade_credit', c.id::text, 'Credito commerciale (recupero)', c.amount_eur, c.amount_eur, c.invoiced_at, c.due_at, c.overdue
  FROM supplier_credit_commitments c WHERE c.status = 'payable';
UPDATE supplier_credit_commitments c SET payable_id = p.id FROM v3522_supplier_payables p WHERE p.origin = 'trade_credit' AND p.source_ref = c.id::text;
INSERT INTO v3522_supplier_payables(world_id, company_id, origin, source_ref, description, initial_eur, residual_eur, opened_at)
SELECT a.world_id, a.company_id, 'backfill_unclassified', 'backfill-0045', 'Debiti operativi preesistenti al sottoregistro (origine non tracciata)',
       a.balance - coalesce(t.s, 0), a.balance - coalesce(t.s, 0), now()
  FROM accounts a JOIN worlds w ON w.id = a.world_id
  LEFT JOIN (SELECT company_id, sum(residual_eur) AS s FROM v3522_supplier_payables WHERE status = 'open' GROUP BY company_id) t ON t.company_id = a.company_id
 WHERE w.engine_version = '3.5.22' AND a.code = '2000' AND a.balance - coalesce(t.s, 0) > 0;
