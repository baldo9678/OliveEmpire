-- M12-B01 — Mercato NPC SPERIMENTALE dell'alpha sandbox (P0-12 approvato solo per l'alpha privata).
-- Tabelle separate dal motore ufficiale: inerti finché un mondo non è registrato in alpha_market_worlds, cosa che
-- consente soltanto il server sandbox (apps/api/src/sandbox.ts) su mondi con orologio virtuale fuori produzione.

CREATE TABLE alpha_market_worlds (
  world_id    uuid PRIMARY KEY REFERENCES worlds(id),
  params      jsonb NOT NULL,           -- { k, f, m, scenario }
  enabled_at  timestamptz NOT NULL DEFAULT now()
);

-- Riserva d'offerta NPC annuale per azienda, distretto e prodotto (cultivar del distretto), dalla capacità compatibile.
CREATE TABLE alpha_npc_offer_pools (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  company_id   uuid NOT NULL REFERENCES companies(id),
  district_id  text NOT NULL,
  product      text NOT NULL CHECK (product IN ('fresh_oil','fresh_table')),
  season_no    integer NOT NULL,
  cultivar     text NOT NULL,
  capacity_kg  numeric(18,3) NOT NULL CHECK (capacity_kg >= 0),
  o0_kg        numeric(18,3) NOT NULL CHECK (o0_kg >= 0),
  remaining_kg numeric(18,3) NOT NULL CHECK (remaining_kg >= 0 AND remaining_kg <= o0_kg),
  created_at   timestamptz NOT NULL,
  PRIMARY KEY (company_id, district_id, product, season_no)
);

-- Tetto distrettuale dell'offerta: f × produzione potenziale dei terreni NPC (ettari del registro non dei giocatori).
CREATE TABLE alpha_npc_district_caps (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  district_id  text NOT NULL,
  season_no    integer NOT NULL,
  cap_kg       numeric(18,3) NOT NULL CHECK (cap_kg >= 0),
  allocated_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (allocated_kg >= 0 AND allocated_kg <= cap_kg),
  PRIMARY KEY (world_id, district_id, season_no)
);

-- Domanda NPC condivisa e finita per distretto, prodotto e annata.
CREATE TABLE alpha_npc_demand_pools (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  district_id  text NOT NULL,
  product      text NOT NULL CHECK (product IN ('fresh_oil','fresh_table','bulk_oil')),
  season_no    integer NOT NULL,
  cultivar     text NOT NULL,
  unit         text NOT NULL CHECK (unit IN ('kg','l')),
  d0           numeric(18,3) NOT NULL CHECK (d0 >= 0),
  remaining    numeric(18,3) NOT NULL CHECK (remaining >= 0 AND remaining <= d0),
  created_at   timestamptz NOT NULL,
  PRIMARY KEY (world_id, district_id, product, season_no)
);

-- Scambi con gli NPC (provenienza e idempotenza).
CREATE TABLE alpha_npc_trades (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  side            text NOT NULL CHECK (side IN ('buy','sell')),
  product         text NOT NULL,
  district_id     text NOT NULL,
  season_no       integer NOT NULL,
  cultivar        text NOT NULL,
  lot_id          uuid NOT NULL REFERENCES inventory_lots(id),
  quantity        numeric(18,3) NOT NULL CHECK (quantity > 0),
  unit            text NOT NULL,
  pbase_eur       numeric(14,6) NOT NULL,
  goods_eur       numeric(14,2) NOT NULL,
  freight_eur     numeric(14,2) NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX alpha_npc_trades_c ON alpha_npc_trades(company_id, season_no);
