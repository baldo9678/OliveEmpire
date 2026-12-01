-- M04-S01/S02/S03 — Industria del motore 3.5.22 (Master §6, §7, §8, §16): sedi a tre edifici di proprietà o in affitto,
-- ampliamenti, macchinari a livelli, blocchi silos neutri, serbatoi inox, revisione strutturale, laboratorio blend.
-- Tabelle nuove con prefisso ind_ (nessuna tabella legacy riscritta). Solo mondi engine_version = '3.5.22'.

-- Livello giocatore: la progressione (XP) arriva con M09; fino ad allora ogni azienda resta al livello iniziale 1
-- di `progression.unlocks`. Nessun meccanismo di gioco lo incrementa in questa fase.
ALTER TABLE companies ADD COLUMN player_level integer NOT NULL DEFAULT 1 CHECK (player_level BETWEEN 1 AND 50);

-- Piano dei conti: depositi cauzionali versati (attivo) e canoni di locazione (costo). Struttura contabile, non parametri.
INSERT INTO accounts(world_id, company_id, code, type, name)
  SELECT c.world_id, c.id, x.code, x.type::account_type, x.name FROM companies c JOIN worlds w ON w.id = c.world_id
  CROSS JOIN (VALUES ('1300','asset','Depositi cauzionali versati'), ('5200','expense','Canoni di locazione')) AS x(code, type, name)
  WHERE w.engine_version = '3.5.22' ON CONFLICT (company_id, code) DO NOTHING;

ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check
  CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot','inox_tank','mensa_silo'));
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_unit_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_unit_check CHECK ((type IN ('silo','inox_tank')) = (unit = 'l'));

CREATE TABLE ind_sites (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  district_id           text NOT NULL,
  tenure                text NOT NULL CHECK (tenure IN ('owned','rented')),
  is_hq                 boolean NOT NULL DEFAULT false,
  production_level      integer NOT NULL CHECK (production_level >= 1),
  warehouse_level       integer NOT NULL CHECK (warehouse_level >= 1),
  office_level          integer NOT NULL CHECK (office_level >= 1),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  land_eur              numeric(16,2) NOT NULL DEFAULT 0 CHECK (land_eur >= 0),
  building_eur          numeric(16,2) NOT NULL DEFAULT 0 CHECK (building_eur >= 0),
  depreciated_eur       numeric(16,2) NOT NULL DEFAULT 0 CHECK (depreciated_eur >= 0 AND depreciated_eur <= building_eur),
  underground_prepared_m2 numeric(14,3) NOT NULL DEFAULT 0 CHECK (underground_prepared_m2 >= 0),
  acquired_at           timestamptz NOT NULL,
  acquired_season_no    integer NOT NULL,
  balance_version_id    uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key       text NOT NULL,
  version               integer NOT NULL DEFAULT 1,
  UNIQUE (company_id, idempotency_key),
  -- nessuna combinazione affitto/proprietà: un affitto è sempre un complesso dello stesso livello
  CHECK (tenure = 'owned' OR (production_level = warehouse_level AND warehouse_level = office_level AND land_eur = 0 AND building_eur = 0))
);
CREATE UNIQUE INDEX ind_sites_one_hq ON ind_sites(company_id) WHERE is_hq AND status = 'active';
CREATE INDEX ind_sites_company ON ind_sites(company_id, status);

CREATE TABLE ind_leases (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL UNIQUE REFERENCES ind_sites(id),
  level                 integer NOT NULL,
  rent_eur_season       numeric(16,2) NOT NULL CHECK (rent_eur_season > 0),
  deposit_eur           numeric(16,2) NOT NULL CHECK (deposit_eur >= 0),
  start_season_no       integer NOT NULL,
  min_end_season_no     integer NOT NULL,
  paid_through_season_no integer NOT NULL,
  notice_season_no      integer,
  end_season_no         integer,
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  unpaid_eur            numeric(16,2) NOT NULL DEFAULT 0 CHECK (unpaid_eur >= 0),
  CHECK (min_end_season_no >= start_season_no),
  CHECK (end_season_no IS NULL OR end_season_no >= min_end_season_no)
);

CREATE TABLE ind_expansions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  building              text NOT NULL CHECK (building IN ('production','warehouse','office')),
  from_level            integer NOT NULL,
  to_level              integer NOT NULL CHECK (to_level = from_level + 1),
  land_eur              numeric(16,2) NOT NULL,
  building_eur          numeric(16,2) NOT NULL,
  prep_m2               numeric(14,3) NOT NULL DEFAULT 0 CHECK (prep_m2 >= 0),
  prep_eur              numeric(16,2) NOT NULL DEFAULT 0 CHECK (prep_eur >= 0),
  status                text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  started_at            timestamptz NOT NULL,
  ready_at              timestamptz NOT NULL,
  cash_reservation_id   uuid,
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX ind_expansions_running ON ind_expansions(site_id, building) WHERE status = 'running';

CREATE TABLE ind_assets (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  kind                  text NOT NULL CHECK (kind IN ('machine','silo_block','inox')),
  family                text CHECK ((kind = 'machine') = (family IS NOT NULL)),
  level                 integer NOT NULL CHECK (level BETWEEN 1 AND 10),
  underground           boolean NOT NULL DEFAULT false CHECK (NOT underground OR kind = 'silo_block'),
  area_m2               numeric(14,3) NOT NULL CHECK (area_m2 >= 0),
  underground_m2        numeric(14,3) NOT NULL DEFAULT 0 CHECK (underground_m2 >= 0),
  status                text NOT NULL CHECK (status IN ('installing','active','upgrading','retired')),
  ready_at              timestamptz,
  condition             numeric(7,3) NOT NULL DEFAULT 100 CHECK (condition BETWEEN 0 AND 100),
  work_h                numeric(16,4) NOT NULL DEFAULT 0 CHECK (work_h >= 0),
  structural_used_h     numeric(16,4) NOT NULL DEFAULT 0 CHECK (structural_used_h >= 0),
  revisions             integer NOT NULL DEFAULT 0 CHECK (revisions >= 0),
  capacity_counted      numeric(16,3) NOT NULL DEFAULT 0 CHECK (capacity_counted >= 0),
  technical_eur         numeric(16,2) NOT NULL CHECK (technical_eur >= 0),
  capex_eur             numeric(16,2) NOT NULL CHECK (capex_eur >= 0),
  premium_factor        numeric(14,10) NOT NULL DEFAULT 1,
  depreciated_eur       numeric(16,2) NOT NULL DEFAULT 0 CHECK (depreciated_eur >= 0 AND depreciated_eur <= capex_eur),
  acquired_at           timestamptz NOT NULL,
  acquired_season_no    integer NOT NULL,
  balance_version_id    uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key       text NOT NULL,
  version               integer NOT NULL DEFAULT 1,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX ind_assets_site ON ind_assets(site_id, kind, family) WHERE status <> 'retired';

CREATE TABLE ind_upgrades (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  asset_id              uuid NOT NULL REFERENCES ind_assets(id),
  from_level            integer NOT NULL,
  to_level              integer NOT NULL CHECK (to_level = from_level + 1),
  cost_eur              numeric(16,2) NOT NULL CHECK (cost_eur >= 0),
  area_after_m2         numeric(14,3) NOT NULL,
  structural_before_h   numeric(16,4),
  structural_after_h    numeric(16,4),
  status                text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  started_at            timestamptz NOT NULL,
  ready_at              timestamptz NOT NULL,
  cash_reservation_id   uuid,
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX ind_upgrades_running ON ind_upgrades(asset_id) WHERE status = 'running';

-- P0-07/P0-23: al massimo una revisione strutturale per asset (`industry.wear.revision_max_per_asset` = 1 nel 3.5.22.3).
CREATE TABLE ind_asset_revisions (
  asset_id              uuid PRIMARY KEY REFERENCES ind_assets(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  cost_eur              numeric(16,2) NOT NULL,
  used_before_h         numeric(16,4) NOT NULL,
  used_after_h          numeric(16,4) NOT NULL CHECK (used_after_h <= used_before_h),
  revised_at            timestamptz NOT NULL,
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);

CREATE TABLE ind_season_charges (
  asset_type            text NOT NULL CHECK (asset_type IN ('building','machine','silo_block','inox')),
  asset_id              uuid NOT NULL,
  season_no             integer NOT NULL,
  company_id            uuid NOT NULL REFERENCES companies(id),
  depreciation_eur      numeric(16,2) NOT NULL,
  maintenance_eur       numeric(16,2) NOT NULL,
  PRIMARY KEY (asset_type, asset_id, season_no)
);

CREATE TABLE ind_blend_recipes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  name                  text NOT NULL,
  version               integer NOT NULL CHECK (version >= 1),
  shares                jsonb NOT NULL,
  created_at            timestamptz NOT NULL,
  UNIQUE (company_id, name, version)
);

CREATE TABLE ind_blend_jobs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  recipe_id             uuid REFERENCES ind_blend_recipes(id),
  target_location_id    uuid NOT NULL REFERENCES storage_locations(id),
  input_l               numeric(16,4) NOT NULL CHECK (input_l > 0),
  output_l              numeric(16,4) NOT NULL CHECK (output_l > 0 AND output_l <= input_l),
  service_eur           numeric(16,2) NOT NULL,
  preview               jsonb NOT NULL,
  status                text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  started_at            timestamptz NOT NULL,
  ready_at              timestamptz NOT NULL,
  cash_reservation_id   uuid,
  output_lot_id         uuid REFERENCES inventory_lots(id),
  idempotency_key       text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX ind_blend_target_running ON ind_blend_jobs(target_location_id) WHERE status = 'running';

-- Serbatoi fisici (vasche dei blocchi silos, inox) come ubicazioni di stock dei lotti, collegati al cespite.
ALTER TABLE storage_locations ADD COLUMN asset_ref uuid REFERENCES ind_assets(id);
CREATE INDEX storage_locations_asset_ref ON storage_locations(asset_ref) WHERE asset_ref IS NOT NULL;

-- L'unicità per distretto (0034) riguarda le ubicazioni agricole e i buffer di campo, non i serbatoi industriali
-- (più vasche e serbatoi inox per sede e distretto).
DROP INDEX storage_locations_agri_district;
CREATE UNIQUE INDEX storage_locations_agri_district ON storage_locations(company_id, type, district_code)
  WHERE district_code IS NOT NULL AND type NOT IN ('inox_tank','mensa_silo');
