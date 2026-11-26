-- Catalogo v3.0 §5 / manuale v1.2 §8: installazione, usura, manutenzione e guasti delle macchine.
-- state: installing (in installazione), ready, maintenance (in manutenzione), broken (guasto in riparazione).
-- available_at: fine dell'installazione, della manutenzione o della riparazione (controllo pigro: dopo
-- quell'istante la macchina è disponibile anche prima che l'evento MACHINE_AVAILABLE sia elaborato).
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS installation_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (installation_cost >= 0);
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'ready'
  CHECK (state IN ('installing','ready','maintenance','broken'));
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS available_at timestamptz;
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS work_hours numeric(14,4) NOT NULL DEFAULT 0 CHECK (work_hours >= 0);

CREATE TABLE IF NOT EXISTS machine_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  asset_id         uuid NOT NULL REFERENCES company_assets(id),
  kind             text NOT NULL CHECK (kind IN ('installation','maintenance','breakdown')),
  code             text NOT NULL,
  cost             numeric(18,2) NOT NULL DEFAULT 0,
  condition_before numeric(6,2) NOT NULL,
  condition_after  numeric(6,2) NOT NULL,
  operation_id     uuid REFERENCES operations(id),
  rng_key          text,
  started_at       timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS machine_events_asset_idx ON machine_events(asset_id, started_at);
-- Un solo guasto per (operazione, tick): il retry dello stesso tick non ne crea un secondo.
CREATE UNIQUE INDEX IF NOT EXISTS machine_events_rng_uq ON machine_events(rng_key) WHERE rng_key IS NOT NULL;
