-- P0-13 approvato (Balance/Master 3.5.22.6): credito fornitori con massimale unico per azienda, condiviso tra tutti i
-- fornitori NPC. Un impegno per ordine: prenotato all'ordine (esposizione non ancora fatturata), debito verso fornitori
-- alla consegna (conto 2000), saldato alla scadenza o in anticipo (ripristina la disponibilità). Separato dal fido (M08).
CREATE TABLE supplier_credit_commitments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  source_type   text NOT NULL CHECK (source_type IN ('pkg_order','agri_material')),
  source_id     uuid NOT NULL,
  amount_eur    numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  status        text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','payable','settled')),
  terms         jsonb NOT NULL,
  reserved_at   timestamptz NOT NULL,
  invoiced_at   timestamptz,
  due_at        timestamptz,
  overdue       boolean NOT NULL DEFAULT false,
  settled_at    timestamptz,
  settled_how   text CHECK (settled_how IN ('due','early')),
  UNIQUE (company_id, source_type, source_id),
  CHECK ((status = 'reserved') = (invoiced_at IS NULL)),
  CHECK ((status = 'settled') = (settled_at IS NOT NULL)),
  CHECK (status = 'reserved' OR due_at IS NOT NULL),
  CHECK (NOT overdue OR status = 'payable')
);
CREATE INDEX supplier_credit_open ON supplier_credit_commitments(company_id, status) WHERE status <> 'settled';
CREATE TRIGGER supplier_credit_engine BEFORE INSERT ON supplier_credit_commitments FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
