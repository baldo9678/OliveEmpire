-- v3.5.1 §6 — rete di agricoltori NPC, conferimenti del sabato per categoria intera e credito commerciale.
CREATE TABLE farmer_npcs (
  id              uuid PRIMARY KEY,
  world_id        uuid NOT NULL REFERENCES worlds(id),
  region_id       uuid NOT NULL REFERENCES regions(id),
  seq             integer NOT NULL,
  name            text NOT NULL,
  hectares        numeric(10,2) NOT NULL CHECK (hectares > 0),
  cultivar_code   text NOT NULL,
  harvest_method  text NOT NULL,
  UNIQUE (world_id, region_id, seq)
);
CREATE TABLE farmer_seasons (
  farmer_id       uuid NOT NULL REFERENCES farmer_npcs(id),
  season_no       integer NOT NULL,
  table_kg        numeric(14,3) NOT NULL,
  oil_kg          numeric(14,3) NOT NULL,
  table_quality   numeric(6,2) NOT NULL,
  oil_quality     numeric(6,2) NOT NULL,
  calibre_shares  jsonb NOT NULL,
  PRIMARY KEY (farmer_id, season_no)
);
-- Un acquirente per categoria per annata (massimo due acquirenti distinti): vincolo univoco.
CREATE TABLE conferment_bookings (
  id              uuid PRIMARY KEY,
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  facility_id     uuid NOT NULL REFERENCES facilities(id),
  farmer_id       uuid NOT NULL REFERENCES farmer_npcs(id),
  season_no       integer NOT NULL,
  category        text NOT NULL CHECK (category IN ('table','oil')),
  price           numeric(12,4) NOT NULL,
  expected_kg     numeric(14,3) NOT NULL,
  advance_share   numeric(6,4) NOT NULL,
  balance_days    integer NOT NULL,
  deliver_at      timestamptz NOT NULL,
  status          text NOT NULL CHECK (status IN ('booked','delivered','cancelled')),
  delivered_kg    numeric(14,3),
  invoice_amount  numeric(14,2),
  lot_id          uuid,
  created_at      timestamptz NOT NULL,
  UNIQUE (farmer_id, season_no, category)
);
CREATE TABLE supplier_payables (
  id              uuid PRIMARY KEY,
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  booking_id      uuid NOT NULL UNIQUE REFERENCES conferment_bookings(id),
  amount          numeric(14,2) NOT NULL CHECK (amount >= 0),
  paid            numeric(14,2) NOT NULL DEFAULT 0,
  due_at          timestamptz NOT NULL,
  status          text NOT NULL CHECK (status IN ('open','overdue','paid')),
  penalized       boolean NOT NULL DEFAULT false,
  paid_at         timestamptz,
  created_at      timestamptz NOT NULL
);
CREATE INDEX supplier_payables_due ON supplier_payables(world_id, status, due_at);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS commercial_reliability numeric(6,2) NOT NULL DEFAULT 65;
