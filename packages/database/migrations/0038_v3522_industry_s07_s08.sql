-- M04-S07/S08 (motore 3.5.22): magazzino unico con prenotazione dei posti pallet, fine vita, dismissione e sostituzione
-- con diritto monouso (Master §7 «Magazzino condiviso», §16). Nessun parametro nuovo: tutti i valori restano nel Balance.

-- Stato di fine vita: l'asset resta fisicamente in sede (area e slot occupati, stock conservato) ma non produce.
ALTER TABLE ind_assets DROP CONSTRAINT IF EXISTS ind_assets_status_check;
ALTER TABLE ind_assets ADD CONSTRAINT ind_assets_status_check CHECK (status IN ('installing','active','upgrading','end_of_life','retired'));
ALTER TABLE ind_assets
  ADD COLUMN end_of_life_at    timestamptz,
  ADD COLUMN retired_at        timestamptz,
  ADD COLUMN retire_reason     text CHECK (retire_reason IN ('end_of_life')),
  ADD COLUMN replaces_asset_id uuid REFERENCES ind_assets(id);
ALTER TABLE ind_assets ADD CONSTRAINT ind_assets_retired_consistent CHECK ((status = 'retired') = (retired_at IS NOT NULL));
-- Un asset dismesso è sostituito al più una volta: nessuna duplicazione.
CREATE UNIQUE INDEX ind_assets_replaces_once ON ind_assets(replaces_asset_id) WHERE replaces_asset_id IS NOT NULL;

-- Diritto di sostituzione univoco, monouso, legato all'asset a fine vita e alla sede; non convertibile in denaro.
CREATE TABLE ind_replacement_rights (
  asset_id              uuid PRIMARY KEY REFERENCES ind_assets(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  kind                  text NOT NULL CHECK (kind IN ('machine','silo_block','inox')),
  family                text,
  level                 integer NOT NULL,
  underground           boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL,
  used_at               timestamptz,
  new_asset_id          uuid UNIQUE REFERENCES ind_assets(id),
  CHECK ((used_at IS NULL) = (new_asset_id IS NULL))
);

-- Storia degli asset (append-only): fine vita, manutenzione, dismissione, sostituzione.
CREATE TABLE ind_asset_events (
  id                    bigserial PRIMARY KEY,
  asset_id              uuid NOT NULL REFERENCES ind_assets(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  at                    timestamptz NOT NULL,
  kind                  text NOT NULL CHECK (kind IN ('end_of_life','maintenance','disposed','replaced_by','replaces')),
  detail                jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (asset_id, kind, at)
);
CREATE INDEX ind_asset_events_asset ON ind_asset_events(asset_id, at);

-- Prenotazione dei posti pallet del magazzino unico della sede (Master §7): riserva prima dell'avvio, consumo atomico.
CREATE TABLE ind_warehouse_reservations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  site_id               uuid NOT NULL REFERENCES ind_sites(id),
  ref_type              text NOT NULL,
  ref_id                text NOT NULL,
  places                integer NOT NULL CHECK (places > 0),
  state                 text NOT NULL DEFAULT 'active' CHECK (state IN ('active','consumed','released')),
  created_at            timestamptz NOT NULL,
  closed_at             timestamptz,
  UNIQUE (site_id, ref_type, ref_id)
);
CREATE INDEX ind_warehouse_reservations_active ON ind_warehouse_reservations(site_id) WHERE state = 'active';
