-- M07-S02 — CRM (OE-027), commesse B2B e priorità (OE-028). Master §10.
-- Nessun cliente o offerta è generato finché la distribuzione delle taglie (P0-15) e la finestra di aggregazione (P0-16)
-- non sono approvate: le tabelle nascono vuote. Le righe `origin = 'test_fixture'` esistono solo nei test dichiarati.

-- Clienti individuali persistenti del mondo (bacino del distretto): un cliente esiste una volta sola nel mondo.
CREATE TABLE com_customers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  district_id   text NOT NULL,
  customer_type text NOT NULL,
  size_class    text NOT NULL CHECK (size_class IN ('small','medium','large')),
  oil_l_annata  numeric(18,3) CHECK (oil_l_annata IS NULL OR oil_l_annata >= 0),
  table_kg_annata numeric(18,3) CHECK (table_kg_annata IS NULL OR table_kg_annata >= 0),
  origin        text NOT NULL CHECK (origin IN ('world_seed','test_fixture')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX com_customers_district ON com_customers(world_id, district_id, customer_type);
CREATE TRIGGER com_customers_engine BEFORE INSERT ON com_customers FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- CRM unico aziendale: una riga per (azienda, cliente) → deduplicazione di lead, clienti e attribuzioni tra canali.
CREATE TABLE com_crm_entries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  customer_id   uuid NOT NULL REFERENCES com_customers(id),
  stage         text NOT NULL CHECK (stage IN ('prospect','lead','client','lost')),
  first_channel text NOT NULL,
  first_season_no integer NOT NULL CHECK (first_season_no >= 1),
  last_purchase_season_no integer,
  seasons_with_purchases integer NOT NULL DEFAULT 0 CHECK (seasons_with_purchases >= 0),
  satisfaction  numeric(6,2) CHECK (satisfaction IS NULL OR satisfaction BETWEEN 0 AND 100),
  created_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, customer_id)
);
CREATE TRIGGER com_crm_entries_engine BEFORE INSERT ON com_crm_entries FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Commesse B2B: offerta → accettata (obbligo) / rifiutata (senza penale) → coperta → spedita / fallita / annullata.
CREATE TABLE com_b2b_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id       uuid NOT NULL,
  company_id     uuid NOT NULL,
  customer_id    uuid NOT NULL REFERENCES com_customers(id),
  channel        text NOT NULL,
  reference_key  text NOT NULL,
  units          integer NOT NULL CHECK (units > 0),
  unit_price_eur numeric(14,4) NOT NULL CHECK (unit_price_eur > 0),
  q_min          numeric(8,4),
  offered_at     timestamptz NOT NULL,
  due_at         timestamptz NOT NULL CHECK (due_at > offered_at),
  status         text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','accepted','covered','rejected','dispatched','failed','cancelled')),
  priority       integer,
  decided_at     timestamptz,
  decision_key   text,
  blocked_reason text,
  origin         text NOT NULL CHECK (origin IN ('crm','test_fixture')),
  version        integer NOT NULL DEFAULT 1,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK ((status IN ('accepted','covered')) = (priority IS NOT NULL)),
  CHECK (status = 'offered' OR decided_at IS NOT NULL)
);
CREATE UNIQUE INDEX com_b2b_orders_priority ON com_b2b_orders(company_id, priority) WHERE status IN ('accepted','covered');
CREATE INDEX com_b2b_orders_company ON com_b2b_orders(company_id, status);
CREATE TRIGGER com_b2b_orders_engine BEFORE INSERT ON com_b2b_orders FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Stato della coda per azienda: versione ottimistica del riordino ed epoca delle riserve (riallocazione deterministica).
CREATE TABLE com_b2b_queue (
  company_id    uuid PRIMARY KEY REFERENCES companies(id),
  version       integer NOT NULL DEFAULT 1,
  alloc_epoch   integer NOT NULL DEFAULT 0
);
