-- Olive Empire — Migrazione 0005: commerciale (Milestone 4)
-- Mercato secondario, NPC, brand/SKU/campagne, rete commerciale, commesse NPC, fatture,
-- calendario premium. Riferimenti: manuale v1.2 §4, §13, §14, §15, §16, §17, §20, §21.

-- =====================================================================
-- Conti aggiuntivi e depositi NPC
-- =====================================================================
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT world_id, id, '5450', 'expense', 'Commissioni di mercato' FROM companies
ON CONFLICT (company_id, code) DO NOTHING;

ALTER TABLE storage_locations ADD COLUMN region_id uuid REFERENCES regions(id);
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot'));
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_depot_region CHECK (type <> 'npc_depot' OR region_id IS NOT NULL);

ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_movement_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('harvest','purchase','sale','scrap','transfer_in','transfer_out','consume','produce','trade_in','trade_out','delivery'));

-- =====================================================================
-- Mercato secondario (§13): ordini con prenotazione, esecuzioni a prezzo dell'ordine in book
-- =====================================================================
CREATE TYPE order_side AS ENUM ('buy','sell');
CREATE TYPE order_status AS ENUM ('open','partially_filled','filled','cancelled','expired');

CREATE TABLE market_orders (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                     bigserial NOT NULL UNIQUE,
  world_id                uuid NOT NULL,
  company_id              uuid NOT NULL,
  side                    order_side NOT NULL,
  product_code            text NOT NULL,
  spec_key                text NOT NULL,
  unit                    unit NOT NULL,
  limit_price             numeric(20,6) NOT NULL CHECK (limit_price > 0),
  original_quantity       numeric(20,6) NOT NULL CHECK (original_quantity > 0),
  remaining_quantity      numeric(20,6) NOT NULL CHECK (remaining_quantity >= 0),
  min_quality             numeric(8,4) NOT NULL DEFAULT 0 CHECK (min_quality BETWEEN 0 AND 100),
  lot_id                  uuid REFERENCES inventory_lots(id),
  destination_location_id uuid REFERENCES storage_locations(id),
  status                  order_status NOT NULL DEFAULT 'open',
  created_at              timestamptz NOT NULL,
  expires_at              timestamptz NOT NULL,
  closed_at               timestamptz,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  CHECK (remaining_quantity <= original_quantity),
  CHECK ((side = 'sell') = (lot_id IS NOT NULL)),
  CHECK ((side = 'buy') = (destination_location_id IS NOT NULL)),
  CHECK (expires_at > created_at)
);
CREATE INDEX market_orders_book_idx ON market_orders(world_id, spec_key, side, status, limit_price, seq) WHERE status IN ('open','partially_filled');
CREATE INDEX market_orders_company_idx ON market_orders(company_id, created_at DESC);

CREATE TABLE market_trades (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL REFERENCES worlds(id),
  buy_order_id       uuid NOT NULL REFERENCES market_orders(id),
  sell_order_id      uuid NOT NULL REFERENCES market_orders(id),
  buyer_company_id   uuid NOT NULL REFERENCES companies(id),
  seller_company_id  uuid NOT NULL REFERENCES companies(id),
  product_code       text NOT NULL,
  spec_key           text NOT NULL,
  seller_lot_id      uuid NOT NULL REFERENCES inventory_lots(id),
  buyer_lot_id       uuid NOT NULL REFERENCES inventory_lots(id),
  quantity           numeric(20,6) NOT NULL CHECK (quantity > 0),
  unit               unit NOT NULL,
  price              numeric(20,6) NOT NULL CHECK (price > 0),
  gross              numeric(18,2) NOT NULL,
  buyer_fee          numeric(18,2) NOT NULL,
  seller_fee         numeric(18,2) NOT NULL,
  transport_cost     numeric(18,2) NOT NULL,
  quality            numeric(8,4) NOT NULL,
  executed_at        timestamptz NOT NULL,
  CHECK (buyer_company_id <> seller_company_id)
);
CREATE INDEX market_trades_spec_idx ON market_trades(world_id, spec_key, executed_at DESC);

-- Prezzi di riferimento NPC dei semilavorati (§13), non imposti agli utenti.
CREATE TABLE npc_reference_prices (
  world_id    uuid NOT NULL REFERENCES worlds(id),
  spec_key    text NOT NULL,
  quote_time  timestamptz NOT NULL,
  price       numeric(20,6) NOT NULL CHECK (price > 0),
  fundamental numeric(20,6) NOT NULL,
  demand_qty  numeric(20,6) NOT NULL,
  supply_qty  numeric(20,6) NOT NULL,
  PRIMARY KEY (world_id, spec_key, quote_time)
);

-- =====================================================================
-- NPC (§16): ruolo, regione, programma per annata
-- =====================================================================
CREATE TABLE npc_profiles (
  company_id  uuid PRIMARY KEY REFERENCES companies(id),
  world_id    uuid NOT NULL REFERENCES worlds(id),
  role        text NOT NULL CHECK (role IN ('supplier','wholesaler')),
  region_id   uuid NOT NULL REFERENCES regions(id),
  depot_id    uuid NOT NULL REFERENCES storage_locations(id),
  UNIQUE (world_id, role, region_id)
);

-- Volumi già prodotti (fornitori) o acquistati (grossisti) per annata: limiti finiti.
CREATE TABLE npc_season_volumes (
  company_id uuid NOT NULL REFERENCES companies(id),
  season_no  integer NOT NULL,
  spec_key   text NOT NULL,
  planned    numeric(20,6) NOT NULL CHECK (planned >= 0),
  done       numeric(20,6) NOT NULL DEFAULT 0 CHECK (done >= 0),
  PRIMARY KEY (company_id, season_no, spec_key)
);

-- =====================================================================
-- Brand, SKU, campagne (§14)
-- =====================================================================
CREATE TABLE brands (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL,
  name        text NOT NULL,
  awareness   numeric(8,4) NOT NULL DEFAULT 0 CHECK (awareness BETWEEN 0 AND 100),
  reputation  numeric(8,4) NOT NULL DEFAULT 50 CHECK (reputation BETWEEN 0 AND 100),
  created_at  timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (world_id, name),
  UNIQUE (id, company_id)
);

CREATE TABLE skus (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id       uuid NOT NULL,
  company_id     uuid NOT NULL,
  brand_id       uuid NOT NULL,
  name           text NOT NULL,
  product_code   text NOT NULL,
  packaging_code text NOT NULL,
  min_quality    numeric(8,4) NOT NULL DEFAULT 0,
  development_cost numeric(18,2) NOT NULL,
  created_at     timestamptz NOT NULL,
  FOREIGN KEY (brand_id, company_id) REFERENCES brands(id, company_id),
  UNIQUE (brand_id, name)
);

CREATE TABLE campaigns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL,
  brand_id    uuid NOT NULL,
  type        text NOT NULL,
  budget      numeric(18,2) NOT NULL CHECK (budget > 0),
  season_no   integer NOT NULL,
  awareness_before numeric(8,4) NOT NULL,
  awareness_after  numeric(8,4) NOT NULL,
  created_at  timestamptz NOT NULL,
  FOREIGN KEY (brand_id, company_id) REFERENCES brands(id, company_id)
);

-- =====================================================================
-- Rete commerciale (§14): livello 1 per tutti, sviluppo a tempo
-- =====================================================================
CREATE TABLE commercial_networks (
  company_id     uuid PRIMARY KEY REFERENCES companies(id),
  world_id       uuid NOT NULL REFERENCES worlds(id),
  level          integer NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 5),
  pending_level  integer CHECK (pending_level IS NULL OR pending_level = level + 1),
  ready_at       timestamptz,
  reliability    numeric(8,4) NOT NULL DEFAULT 70 CHECK (reliability BETWEEN 0 AND 100),
  CHECK ((pending_level IS NULL) = (ready_at IS NULL))
);

-- =====================================================================
-- Commesse NPC (§15), contratti, fatture
-- =====================================================================
CREATE TYPE commission_status AS ENUM ('open','accepted','partially_delivered','fulfilled','expired','defaulted');

CREATE TABLE npc_purchase_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  region_id       uuid NOT NULL REFERENCES regions(id),
  season_no       integer NOT NULL,
  rng_key         text NOT NULL UNIQUE,
  client_name     text NOT NULL,
  channel         text NOT NULL,
  segment         text NOT NULL,
  product_code    text NOT NULL,
  unit            unit NOT NULL,
  oil_classes     text[] NOT NULL DEFAULT '{}',
  categories      text[] NOT NULL DEFAULT '{}',
  min_quality     numeric(8,4) NOT NULL,
  min_design      integer NOT NULL DEFAULT 0,
  min_awareness   numeric(8,4) NOT NULL DEFAULT 0,
  min_network     integer NOT NULL CHECK (min_network BETWEEN 1 AND 5),
  quantity        numeric(20,6) NOT NULL CHECK (quantity > 0),
  unit_price      numeric(20,6) NOT NULL CHECK (unit_price > 0),
  payment_hours   integer NOT NULL CHECK (payment_hours >= 0),
  delivery_hours  integer NOT NULL CHECK (delivery_hours > 0),
  penalty_rate    numeric(8,6) NOT NULL,
  accept_until    timestamptz NOT NULL,
  status          commission_status NOT NULL DEFAULT 'open',
  created_at      timestamptz NOT NULL,
  -- contratto (dopo l'accettazione)
  seller_company_id uuid REFERENCES companies(id),
  accepted_at     timestamptz,
  due_at          timestamptz,
  delivered_qty   numeric(20,6) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  penalty_amount  numeric(18,2),
  closed_at       timestamptz,
  CHECK (delivered_qty <= quantity + 0.000001),
  CHECK ((status = 'open' OR status = 'expired') = (seller_company_id IS NULL))
);
CREATE INDEX npc_po_open_idx ON npc_purchase_orders(world_id, status, accept_until);
CREATE INDEX npc_po_seller_idx ON npc_purchase_orders(seller_company_id, status);

CREATE TABLE commission_deliveries (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES npc_purchase_orders(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  lot_id        uuid NOT NULL REFERENCES inventory_lots(id),
  quantity      numeric(20,6) NOT NULL CHECK (quantity > 0),
  quality       numeric(8,4) NOT NULL,
  revenue       numeric(18,2) NOT NULL,
  cogs          numeric(18,2) NOT NULL,
  transport_cost numeric(18,2) NOT NULL,
  delivered_at  timestamptz NOT NULL
);

CREATE TYPE invoice_status AS ENUM ('issued','paid');
CREATE TABLE invoices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  debtor_name   text NOT NULL,
  order_id      uuid REFERENCES npc_purchase_orders(id),
  delivery_id   uuid REFERENCES commission_deliveries(id),
  amount        numeric(18,2) NOT NULL CHECK (amount > 0),
  issued_at     timestamptz NOT NULL,
  due_at        timestamptz NOT NULL,
  paid_at       timestamptz,
  status        invoice_status NOT NULL DEFAULT 'issued',
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
);
CREATE INDEX invoices_company_idx ON invoices(company_id, status, due_at);

-- Budget di domanda per annata, regione e prodotto (§15): consumato quando la commessa è proposta,
-- restituito solo se scade senza accettazione.
CREATE TABLE npc_demand_budgets (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  season_no    integer NOT NULL,
  region_id    uuid NOT NULL REFERENCES regions(id),
  product_code text NOT NULL,
  budget       numeric(20,6) NOT NULL CHECK (budget >= 0),
  released     numeric(20,6) NOT NULL DEFAULT 0 CHECK (released >= 0),
  PRIMARY KEY (world_id, season_no, region_id, product_code)
);

-- =====================================================================
-- Calendario premium (§4)
-- =====================================================================
CREATE TYPE scheduled_op_status AS ENUM ('scheduled','started','blocked','cancelled','suspended');
CREATE TABLE scheduled_operations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  user_id       uuid NOT NULL REFERENCES users(id),
  kind          text NOT NULL CHECK (kind IN ('farm_task','process')),
  label         text NOT NULL,
  request       jsonb NOT NULL,
  start_at      timestamptz NOT NULL,
  status        scheduled_op_status NOT NULL DEFAULT 'scheduled',
  blocked_reason text,
  operation_id  uuid REFERENCES operations(id),
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE INDEX scheduled_operations_company_idx ON scheduled_operations(company_id, start_at);
