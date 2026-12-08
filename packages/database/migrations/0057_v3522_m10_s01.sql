-- Olive Empire — Migrazione 0057: M10-S01 consorzi (Master §12, Balance 3.5.22.11 `consortium`) + consolidamento M09.
--
-- * Correzione DEC-177: l'XP B2B matura alla consegna confermata, non alla partenza (ricavo e XP distinti).
-- * Consorzi: un consorzio per distretto/cultivar scelto dal fondatore, adesione unica per azienda, consiglio,
--   fondo separato (mai negativo, quota libera e vincolata), quote d'ingresso e annuali, log trasparente.
-- * Commesse consortili: aste a sconto crescente con garanzia vincolata sul fondo, conferimenti vincolanti con
--   riserva della merce nel sito del socio, consegna tutto o niente, fallimento con perdita della garanzia.
--   La generazione delle commesse resta bloccata (P0-12, P0-24, P0-09): ammesse solo righe di prova `test_fixture`.

-- ------------------------------------------------------------------------------------------------ DEC-177 corretta
ALTER TABLE com_b2b_orders ADD COLUMN dispatched_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN delivered_at timestamptz;
ALTER TABLE com_b2b_orders ADD COLUMN xp_revenue_net_eur numeric(20,2);
ALTER TABLE com_b2b_orders ADD COLUMN xp_ext_cost_eur numeric(20,4);
ALTER TABLE com_b2b_orders DROP CONSTRAINT IF EXISTS com_b2b_orders_status_check;
ALTER TABLE com_b2b_orders ADD CONSTRAINT com_b2b_orders_status_check
  CHECK (status IN ('offered','accepted','covered','rejected','dispatched','delivered','failed','cancelled'));
ALTER TABLE prog_xp_events DROP CONSTRAINT IF EXISTS prog_xp_events_source_check;
ALTER TABLE prog_xp_events ADD CONSTRAINT prog_xp_events_source_check CHECK (source IN ('b2b','retail','consortium'));

-- ------------------------------------------------------------------------------------------------ piano dei conti
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, '5850', 'expense'::account_type, 'Quote e contributi consortili'
  FROM companies c JOIN worlds w ON w.id = c.world_id
 WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;

-- ------------------------------------------------------------------------------------------------ consorzi
CREATE TABLE cons_consortia (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id            uuid NOT NULL REFERENCES worlds(id),
  name                text NOT NULL CHECK (length(name) BETWEEN 3 AND 60),
  district_id         text NOT NULL,
  cultivar            text NOT NULL,
  founder_company_id  uuid NOT NULL REFERENCES companies(id),
  status              text NOT NULL DEFAULT 'forming' CHECK (status IN ('forming','active','inactive')),
  xp                  numeric(20,6) NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level               integer NOT NULL DEFAULT 1 CHECK (level >= 1),
  entry_fee_eur       numeric(14,2) NOT NULL CHECK (entry_fee_eur >= 0),
  annual_fee_eur      numeric(14,2) NOT NULL CHECK (annual_fee_eur >= 0),
  creation_eur        numeric(14,2) NOT NULL CHECK (creation_eur >= 0),
  board_initialized   boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL,
  balance_version_id  uuid NOT NULL,
  idempotency_key     text NOT NULL,
  version             integer NOT NULL DEFAULT 1,
  UNIQUE (founder_company_id, idempotency_key)
);
CREATE UNIQUE INDEX cons_consortia_name ON cons_consortia(world_id, lower(name));

-- Fondo separato: nessun debito, mai negativo; la quota vincolata (garanzie) non supera la cassa.
CREATE TABLE cons_fund (
  consortium_id uuid PRIMARY KEY REFERENCES cons_consortia(id),
  cash_eur      numeric(18,2) NOT NULL DEFAULT 0 CHECK (cash_eur >= 0),
  locked_eur    numeric(18,2) NOT NULL DEFAULT 0 CHECK (locked_eur >= 0),
  CHECK (locked_eur <= cash_eur)
);
CREATE TABLE cons_fund_moves (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consortium_id uuid NOT NULL REFERENCES cons_consortia(id),
  kind          text NOT NULL CHECK (kind IN ('entry_fee','annual_fee','guarantee_lock','guarantee_release','guarantee_forfeit','contract_share')),
  company_id    uuid REFERENCES companies(id),
  amount_eur    numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  cash_after    numeric(18,2) NOT NULL,
  locked_after  numeric(18,2) NOT NULL,
  ref           text,
  event_id      text NOT NULL UNIQUE,
  at            timestamptz NOT NULL
);
CREATE INDEX cons_fund_moves_c ON cons_fund_moves(consortium_id, at);

CREATE TABLE cons_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consortium_id   uuid NOT NULL REFERENCES cons_consortia(id),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL REFERENCES companies(id),
  status          text NOT NULL CHECK (status IN ('pending','active','left','rejected','withdrawn')),
  board_seat      boolean NOT NULL DEFAULT false,
  is_founder      boolean NOT NULL DEFAULT false,
  entry_fee_eur   numeric(14,2) NOT NULL DEFAULT 0,
  requested_at    timestamptz NOT NULL,
  admitted_at     timestamptz,
  decided_by      uuid REFERENCES companies(id),
  left_at         timestamptz,
  idempotency_key text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  CHECK (NOT board_seat OR status = 'active'),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
-- Una sola adesione per azienda (anche con sedi secondarie): una richiesta pendente conta come adesione in corso.
CREATE UNIQUE INDEX cons_members_one ON cons_members(company_id) WHERE status IN ('pending','active');
CREATE INDEX cons_members_c ON cons_members(consortium_id, status);

CREATE TABLE cons_dues (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consortium_id uuid NOT NULL REFERENCES cons_consortia(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  season_no     integer NOT NULL,
  amount_eur    numeric(14,2) NOT NULL CHECK (amount_eur > 0),
  status        text NOT NULL CHECK (status IN ('paid','unpaid')),
  paid_at       timestamptz,
  UNIQUE (consortium_id, company_id, season_no)
);

CREATE TABLE cons_log (
  id            bigserial PRIMARY KEY,
  consortium_id uuid NOT NULL REFERENCES cons_consortia(id),
  at            timestamptz NOT NULL,
  kind          text NOT NULL,
  company_id    uuid REFERENCES companies(id),
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX cons_log_c ON cons_log(consortium_id, at DESC, id DESC);

-- ------------------------------------------------------------------------------------------------ commesse e aste
CREATE TABLE cons_contracts (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  origin                text NOT NULL CHECK (origin IN ('generated','test_fixture')),
  cultivar              text NOT NULL,
  league                integer NOT NULL CHECK (league BETWEEN 1 AND 4),
  product               text NOT NULL CHECK (product IN ('OIL','TABLE_OLIVES','FRESH_OLIVES')),
  kind                  text NOT NULL CHECK (kind IN ('fresh','bulk','pack')),
  method                text,
  format_id             text,
  container_format      text,
  min_q                 numeric(8,4) NOT NULL,
  unit_size             numeric(20,6) NOT NULL CHECK (unit_size > 0),
  unit_label            text NOT NULL,
  units                 integer NOT NULL CHECK (units > 0),
  vbase_eur             numeric(18,2) NOT NULL CHECK (vbase_eur > 0),
  reserve_discount      numeric(8,6) NOT NULL,
  published_at          timestamptz NOT NULL,
  auction_ends_at       timestamptz NOT NULL,
  extended_min          integer NOT NULL DEFAULT 0,
  deadline_at           timestamptz NOT NULL,
  status                text NOT NULL DEFAULT 'auction' CHECK (status IN ('auction','unawarded','awarded','covered','dispatched','delivered','failed')),
  best_bid_id           uuid,
  winner_consortium_id  uuid REFERENCES cons_consortia(id),
  winning_discount      numeric(8,6),
  guarantee_eur         numeric(18,2),
  blocked_reason        text,
  dispatched_at         timestamptz,
  delivered_at          timestamptz,
  failed_at             timestamptz,
  revenue_eur           numeric(18,2),
  treasury_eur          numeric(18,2),
  balance_version_id    uuid NOT NULL,
  version               integer NOT NULL DEFAULT 1,
  CHECK (deadline_at > auction_ends_at)
);
CREATE INDEX cons_contracts_open ON cons_contracts(world_id, status, cultivar, league);

CREATE TABLE cons_bids (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     uuid NOT NULL REFERENCES cons_contracts(id),
  consortium_id   uuid NOT NULL REFERENCES cons_consortia(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  discount        numeric(8,6) NOT NULL CHECK (discount > 0 AND discount < 1),
  guarantee_eur   numeric(18,2) NOT NULL CHECK (guarantee_eur > 0),
  status          text NOT NULL CHECK (status IN ('leading','outbid','won','lost')),
  placed_at       timestamptz NOT NULL,
  idempotency_key text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX cons_bids_c ON cons_bids(contract_id, placed_at);
-- Una sola offerta in testa per commessa.
CREATE UNIQUE INDEX cons_bids_leading ON cons_bids(contract_id) WHERE status IN ('leading','won');
ALTER TABLE cons_contracts ADD CONSTRAINT cons_contracts_best_bid FOREIGN KEY (best_bid_id) REFERENCES cons_bids(id);

CREATE TABLE cons_contributions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id     uuid NOT NULL REFERENCES cons_contracts(id),
  consortium_id   uuid NOT NULL REFERENCES cons_consortia(id),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL REFERENCES companies(id),
  lot_id          uuid NOT NULL REFERENCES inventory_lots(id),
  units           integer NOT NULL CHECK (units > 0),
  quantity        numeric(20,6) NOT NULL CHECK (quantity > 0),
  status          text NOT NULL CHECK (status IN ('reserved','consumed','released')),
  revenue_eur     numeric(18,2),
  ext_cost_eur    numeric(20,4),
  cogs_eur        numeric(18,2),
  created_at      timestamptz NOT NULL,
  closed_at       timestamptz,
  idempotency_key text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE INDEX cons_contributions_c ON cons_contributions(contract_id, status);
CREATE INDEX cons_contributions_m ON cons_contributions(company_id, status);
