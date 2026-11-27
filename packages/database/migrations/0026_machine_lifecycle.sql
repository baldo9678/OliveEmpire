-- v3.5.3 consolidato C4 §9 — ciclo di vita delle macchine: condizione C riparabile, vita strutturale W irreversibile
-- (quota della vita nominale consumata), seriale persistente; mercato dell'usato con storico invariato.
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS w_share numeric(10,6) NOT NULL DEFAULT 0 CHECK (w_share >= 0);
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS serial text;
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS origin_acquired_at timestamptz;
UPDATE company_assets SET serial = 'OE-' || upper(substr(replace(id::text, '-', ''), 1, 10)) WHERE serial IS NULL;
UPDATE company_assets SET origin_acquired_at = acquired_at WHERE origin_acquired_at IS NULL;
-- Storico senza reset: le ore già lavorate diventano vita consumata (ore equivalenti ÷ vita nominale della categoria).
UPDATE company_assets SET w_share = round((work_hours / CASE
    WHEN asset_code IN ('micro_mill','washer','oil_crusher','malaxer','decanter','separator') THEN 8000
    WHEN asset_code IN ('calibrator','crusher','pitter','grinder','mixer') THEN 10000
    WHEN asset_code IN ('bottler','capper_labeler','jar_filler','jar_capper','pasteurizer','retail_tray_sealer','bucket_filler','bucket_closer',
                        'olive_drum_filler','oil_drum_filler','ibc_filler','cartoner') THEN 12000
    ELSE NULL END)::numeric, 6)
 WHERE w_share = 0 AND work_hours > 0 AND asset_code IN ('micro_mill','washer','oil_crusher','malaxer','decanter','separator','calibrator','crusher','pitter',
   'grinder','mixer','bottler','capper_labeler','jar_filler','jar_capper','pasteurizer','retail_tray_sealer','bucket_filler','bucket_closer',
   'olive_drum_filler','oil_drum_filler','ibc_filler','cartoner');
ALTER TABLE company_assets ALTER COLUMN serial SET DEFAULT ('OE-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)));
ALTER TABLE company_assets ALTER COLUMN serial SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS company_assets_serial_live ON company_assets(serial) WHERE status = 'installed';

-- Usato ritirato dal rivenditore NPC: offerta finita, al valore d'usato; stesso seriale, condizione, vita consumata ed età.
CREATE TABLE used_machine_offers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  serial           text NOT NULL,
  asset_code       text NOT NULL,
  size             text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('machine','farm')),
  condition        numeric(6,2) NOT NULL,
  w_share          numeric(10,6) NOT NULL,
  work_hours       numeric(14,4) NOT NULL DEFAULT 0,
  origin_acquired_at timestamptz NOT NULL,
  seller_company_id uuid REFERENCES companies(id),
  source_asset_id  uuid NOT NULL,
  price            numeric(14,2) NOT NULL CHECK (price >= 0),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','sold')),
  created_at       timestamptz NOT NULL,
  sold_at          timestamptz,
  buyer_company_id uuid REFERENCES companies(id),
  UNIQUE (source_asset_id)
);
CREATE INDEX used_machine_offers_open ON used_machine_offers(world_id, asset_code) WHERE status = 'open';
