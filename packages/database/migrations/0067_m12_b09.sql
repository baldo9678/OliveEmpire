-- M12-B09: agenti commerciali (N11-A), fiere (N11-F), trasferimenti di sfuso e semilavorati con contenitori propri (T1),
-- conferma esplicita delle offerte GDO/PL speciali o sottocosto (E1). Solo aggiunte, compatibile con PostgreSQL 16.

-- 1) N11-A: agenti. Un rapporto di servizio per riga; periodi di 168 h dalla data d'assunzione.
CREATE TABLE IF NOT EXISTS com_agents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  agent_type        text NOT NULL,
  home_district     text NOT NULL,
  category          text CHECK (category IS NULL OR category IN ('oil','table')),
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','notice','ended')),
  fixed_eur         numeric(14,2) NOT NULL CHECK (fixed_eur >= 0),
  commission        numeric(8,6) NOT NULL CHECK (commission >= 0 AND commission < 1),
  prospects_annata  integer NOT NULL CHECK (prospects_annata > 0),
  conversion        numeric(8,6) NOT NULL CHECK (conversion >= 0 AND conversion <= 1),
  period_no         integer NOT NULL DEFAULT 1 CHECK (period_no >= 1),
  period_started_at timestamptz NOT NULL,
  period_ends_at    timestamptz NOT NULL,
  hired_at          timestamptz NOT NULL,
  notice_at         timestamptz,
  ended_at          timestamptz,
  end_reason        text,
  idempotency_key   text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  CHECK (period_ends_at > period_started_at)
);
CREATE INDEX IF NOT EXISTS com_agents_company ON com_agents(company_id, status);
CREATE TABLE IF NOT EXISTS com_agent_periods (
  agent_id     uuid NOT NULL REFERENCES com_agents(id),
  period_no    integer NOT NULL,
  started_at   timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  fixed_eur    numeric(14,2) NOT NULL,
  PRIMARY KEY (agent_id, period_no)
);
CREATE TABLE IF NOT EXISTS com_agent_prospects (
  agent_id     uuid NOT NULL REFERENCES com_agents(id),
  period_no    integer NOT NULL,
  idx          integer NOT NULL CHECK (idx >= 0),
  at           timestamptz NOT NULL,
  customer_id  uuid REFERENCES com_customers(id),
  outcome      text NOT NULL CHECK (outcome IN ('client','lead','lost','skipped_crm','skipped_audience')),
  probability  numeric(10,8),
  draw         numeric(20,16),
  PRIMARY KEY (agent_id, period_no, idx)
);

-- 2) N11-F: iscrizioni alle fiere e prospect assegnati (bacino unico, nessun duplicato nella stessa edizione).
CREATE TABLE IF NOT EXISTS com_fair_registrations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  fair_name         text NOT NULL,
  season_no         integer NOT NULL,
  stand             integer NOT NULL CHECK (stand BETWEEN 1 AND 4),
  stand_eur         numeric(14,2) NOT NULL,
  category          text CHECK (category IS NULL OR category IN ('oil','table')),
  opens_at          timestamptz NOT NULL,
  closes_at         timestamptz NOT NULL,
  prospects_planned integer NOT NULL CHECK (prospects_planned >= 0),
  prospects_given   integer NOT NULL DEFAULT 0,
  clients           integer NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered','held')),
  registered_at     timestamptz NOT NULL,
  idempotency_key   text NOT NULL,
  UNIQUE (company_id, fair_name, season_no),
  UNIQUE (company_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS com_fair_prospects (
  registration_id uuid NOT NULL REFERENCES com_fair_registrations(id),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  fair_name       text NOT NULL,
  season_no       integer NOT NULL,
  round           integer NOT NULL,
  customer_id     uuid REFERENCES com_customers(id),
  outcome         text NOT NULL CHECK (outcome IN ('client','lead','lost','skipped_crm')),
  probability     numeric(10,8),
  draw            numeric(20,16)
);
CREATE UNIQUE INDEX IF NOT EXISTS com_fair_prospects_unique ON com_fair_prospects(world_id, fair_name, season_no, customer_id) WHERE customer_id IS NOT NULL;

-- 3) Provenienza del cliente (tracciabilità) e commissione d'agente sull'incasso (attribuita una sola volta).
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS agent_id uuid REFERENCES com_agents(id);
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS fair_registration_id uuid REFERENCES com_fair_registrations(id);
ALTER TABLE com_receivables ADD COLUMN IF NOT EXISTS agent_id uuid REFERENCES com_agents(id);
ALTER TABLE com_receivables ADD COLUMN IF NOT EXISTS agent_commission_rate numeric(8,6);
ALTER TABLE com_receivables ADD COLUMN IF NOT EXISTS agent_commission_eur numeric(14,2);

-- 4) T1: trasferimento di contenitori pieni propri fra sedi, travaso a destinazione e reso del vuoto.
CREATE TABLE IF NOT EXISTS ind_container_transfers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL REFERENCES worlds(id),
  company_id         uuid NOT NULL REFERENCES companies(id),
  from_site_id       uuid NOT NULL REFERENCES ind_sites(id),
  to_site_id         uuid NOT NULL REFERENCES ind_sites(id),
  target_location_id uuid NOT NULL REFERENCES storage_locations(id),
  container_ids      uuid[] NOT NULL,
  format_id          text NOT NULL CHECK (format_id IN ('PK04','PK08')),
  quantity           numeric(20,6) NOT NULL CHECK (quantity > 0),
  pallet_eq          integer NOT NULL CHECK (pallet_eq > 0),
  freight_out_eur    numeric(14,2) NOT NULL CHECK (freight_out_eur >= 0),
  freight_back_eur   numeric(14,2),
  unload_eur         numeric(14,2),
  minutes            integer NOT NULL CHECK (minutes >= 0),
  status             text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','unloaded','returned')),
  departed_at        timestamptz NOT NULL,
  arrive_at          timestamptz NOT NULL,
  unloaded_at        timestamptz,
  return_arrive_at   timestamptz,
  returned_at        timestamptz,
  result_lot_id      uuid REFERENCES inventory_lots(id),
  idempotency_key    text NOT NULL,
  CHECK (from_site_id <> to_site_id),
  UNIQUE (company_id, idempotency_key)
);
ALTER TABLE pkg_containers DROP CONSTRAINT IF EXISTS pkg_containers_status_check;
ALTER TABLE pkg_containers ADD CONSTRAINT pkg_containers_status_check CHECK (status IN ('empty','full','in_transit','ceded','retired','dirty','cleaning','clean','at_counterparty','returning'));

-- 5) E1: rischio dell'offerta di gara mostrato e confermato.
ALTER TABLE com_gdo_bids ADD COLUMN IF NOT EXISTS risk jsonb;
ALTER TABLE com_gdo_bids ADD COLUMN IF NOT EXISTS risk_confirmed boolean NOT NULL DEFAULT false;

-- 6) Gare aperte da clienti acquisiti con agenti o fiere (N11), oltre alle campagne.
ALTER TABLE com_gdo_tenders DROP CONSTRAINT IF EXISTS com_gdo_tenders_origin_check;
ALTER TABLE com_gdo_tenders ADD CONSTRAINT com_gdo_tenders_origin_check CHECK (origin IN ('campaign','agent','fair','test_fixture'));
