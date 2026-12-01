-- M04-S04/S05/S06 — Costruzione con SAL, coda automatica delle olive fresche, crivellatura e smistamento nelle vasche,
-- campagne di maturazione, trasformazioni secondarie, molitura, travaso diretto (Master §6, §7, §8).

ALTER TABLE ind_sites DROP CONSTRAINT ind_sites_status_check;
ALTER TABLE ind_sites ADD CONSTRAINT ind_sites_status_check CHECK (status IN ('active','closed','under_construction','suspended'));
-- Politica d'ingresso (Master §7 «integrato: politica mensa/olio/entrambe compatibile con dotazioni») e filtro integrato opzionale.
ALTER TABLE ind_sites ADD COLUMN intake_policy text NOT NULL DEFAULT 'both' CHECK (intake_policy IN ('table','oil','both'));
ALTER TABLE ind_sites ADD COLUMN oil_filter boolean NOT NULL DEFAULT false;

ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check
  CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot','inox_tank','mensa_silo','intake_queue'));
DROP INDEX storage_locations_agri_district;
CREATE UNIQUE INDEX storage_locations_agri_district ON storage_locations(company_id, type, district_code)
  WHERE district_code IS NOT NULL AND type NOT IN ('inox_tank','mensa_silo','intake_queue');

CREATE TABLE ind_constructions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL UNIQUE REFERENCES ind_sites(id),
  total_eur             numeric(16,2) NOT NULL CHECK (total_eur > 0),
  land_eur              numeric(16,2) NOT NULL,
  depreciable_eur       numeric(16,2) NOT NULL,
  tranches              jsonb NOT NULL,
  paid_eur              numeric(16,2) NOT NULL DEFAULT 0 CHECK (paid_eur >= 0 AND paid_eur <= total_eur),
  next_tranche          integer NOT NULL DEFAULT 1,
  duration_h            numeric(12,3) NOT NULL,
  progress_h            numeric(12,3) NOT NULL DEFAULT 0,
  status                text NOT NULL DEFAULT 'running' CHECK (status IN ('running','suspended','completed')),
  resumed_at            timestamptz NOT NULL,
  ready_at              timestamptz,
  suspended_reason      text,
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);

-- Stato delle vasche neutre: cultivar e gruppo di calibro assegnati dal primo carico, flag di campagna per annata.
CREATE TABLE ind_silo_tanks (
  location_id           uuid PRIMARY KEY REFERENCES storage_locations(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  block_asset_id        uuid NOT NULL REFERENCES ind_assets(id),
  ord                   integer NOT NULL,
  cultivar              text,
  calibre               text CHECK (calibre IN ('large','medium','small')),
  maturity              text CHECK (maturity IN ('green','turning','black')),
  campaign_season       integer,
  campaign_id           uuid,
  status                text NOT NULL DEFAULT 'empty' CHECK (status IN ('empty','filling','maturing','mature')),
  CHECK ((status = 'empty') = (cultivar IS NULL))
);
CREATE INDEX ind_silo_tanks_site ON ind_silo_tanks(site_id, ord);

-- Prenotazioni di capienza (vasche in kg, inox in L) per l'output previsto dei lavori in coda.
CREATE TABLE ind_space_reservations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id           uuid NOT NULL REFERENCES storage_locations(id),
  job_id                uuid NOT NULL,
  quantity              numeric(18,6) NOT NULL CHECK (quantity > 0),
  state                 text NOT NULL DEFAULT 'active' CHECK (state IN ('active','consumed','released'))
);
CREATE INDEX ind_space_reservations_loc ON ind_space_reservations(location_id) WHERE state = 'active';

CREATE TABLE ind_jobs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  kind                  text NOT NULL CHECK (kind IN ('cr','fr','secondary','transfer')),
  family                text,
  seq                   bigserial,
  input_lot_id          uuid REFERENCES inventory_lots(id),
  quantity              numeric(18,6) NOT NULL CHECK (quantity > 0),
  status                text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','blocked')),
  queued_at             timestamptz NOT NULL,
  start_at              timestamptz,
  end_at                timestamptz,
  cost_eur              numeric(16,2) NOT NULL DEFAULT 0,
  work_h                numeric(16,4) NOT NULL DEFAULT 0,
  cash_reservation_id   uuid,
  detail                jsonb NOT NULL DEFAULT '{}'::jsonb,
  blocked_reason        text,
  idempotency_key       text,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX ind_jobs_queue ON ind_jobs(site_id, family, status, seq);
CREATE UNIQUE INDEX ind_jobs_one_running ON ind_jobs(site_id, family) WHERE status = 'running' AND kind IN ('cr','fr');

CREATE TABLE ind_campaigns (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  season_no             integer NOT NULL,
  method                text NOT NULL CHECK (method IN ('DO','SV','GR','CA','SS')),
  cultivar              text NOT NULL,
  calibre               text NOT NULL,
  tank_ids              uuid[] NOT NULL,
  kg                    numeric(18,6) NOT NULL CHECK (kg > 0),
  output_kg             numeric(18,6) NOT NULL,
  cost_eur              numeric(16,2) NOT NULL,
  status                text NOT NULL DEFAULT 'maturing' CHECK (status IN ('maturing','completed')),
  started_at            timestamptz NOT NULL,
  ready_at              timestamptz NOT NULL,
  cash_reservation_id   uuid,
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);

-- Vasche dei blocchi già acquistati (M04-S02): stato iniziale vuoto, ordine dal nome.
INSERT INTO ind_silo_tanks(location_id, company_id, site_id, block_asset_id, ord)
  SELECT s.id, s.company_id, a.site_id, a.id, row_number() OVER (PARTITION BY a.site_id ORDER BY a.acquired_at, a.id, s.name)
    FROM storage_locations s JOIN ind_assets a ON a.id = s.asset_ref WHERE s.type = 'mensa_silo';

-- Coda d'ingresso per le sedi già esistenti (una ubicazione per sede).
INSERT INTO storage_locations(world_id, company_id, type, name, capacity, decay_class, unit, district_code)
  SELECT s.world_id, s.company_id, 'intake_queue', 'Coda ' || s.id, 1000000000000, 'fresh', 'kg', s.district_id FROM ind_sites s WHERE s.status = 'active';
