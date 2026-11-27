-- v3.5.5 D1 — cataloghi versionati del nuovo modello d'investimento (migrazione additiva, nessun dato esistente toccato).
-- Categorie fondiarie (420 template commerciali), 60 linee complete, 48 distretti: righe per versione di bilanciamento,
-- come gli altri cataloghi. I contatori d'espansione per azienda nascono vuoti: i beni posseduti prima della v3.5.5 non
-- li incrementano (la dotazione iniziale e il rinnovo non sono acquisti d'espansione, §5).
CREATE TABLE IF NOT EXISTS land_categories (
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  id                 text NOT NULL CHECK (id ~ '^LAND:[a-z]+:[TIS]:[0-9]+:(XS|S|M|L|XL)$'),
  cultivar_code      text NOT NULL,
  technology         text NOT NULL CHECK (technology IN ('traditional','intensive','superintensive')),
  initial_age        integer NOT NULL CHECK (initial_age > 0),
  size_code          text NOT NULL CHECK (size_code IN ('XS','S','M','L','XL')),
  area_ha            numeric(10,3) NOT NULL CHECK (area_ha > 0),
  base_price_per_ha  numeric(14,2) NOT NULL CHECK (base_price_per_ha > 0),
  PRIMARY KEY (balance_version_id, id)
);

CREATE TABLE IF NOT EXISTS line_skus (
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  id                 text NOT NULL CHECK (id ~ '^LINE:[A-Z]{2}:(S|M|L|XL)$'),
  family             text NOT NULL,
  size_code          text NOT NULL CHECK (size_code IN ('S','M','L','XL')),
  capacity           numeric(14,3) NOT NULL CHECK (capacity > 0),
  capacity_unit      text NOT NULL,
  cycle_hours        numeric(8,3),
  price_base         numeric(14,2) NOT NULL CHECK (price_base > 0),
  footprint_m2       numeric(10,2) NOT NULL CHECK (footprint_m2 > 0),
  install_hours      numeric(8,2) NOT NULL,
  setup_cost         numeric(10,2) NOT NULL,
  PRIMARY KEY (balance_version_id, id)
);

CREATE TABLE IF NOT EXISTS districts (
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  id                 text NOT NULL,
  name               text NOT NULL,
  cultivar_code      text NOT NULL,
  country            text NOT NULL,
  weight             numeric(6,3) NOT NULL,
  total_ha           numeric(14,3) NOT NULL CHECK (total_ha > 0),
  productive_ha      numeric(14,3) NOT NULL CHECK (productive_ha >= 0),
  reserve_ha         numeric(14,3) NOT NULL CHECK (reserve_ha >= 0),
  PRIMARY KEY (balance_version_id, id)
);

-- §5/§6.5: contatore d'espansione per azienda e categoria fondiaria (LAND:…) o famiglia di linee (LINE:FR …). Lo modifica
-- solo il server, nella stessa transazione dell'acquisto concluso; non si azzera vendendo o cambiando distretto.
CREATE TABLE IF NOT EXISTS company_asset_counters (
  company_id           uuid NOT NULL REFERENCES companies(id),
  counter_key          text NOT NULL,
  completed_count      integer NOT NULL DEFAULT 0 CHECK (completed_count >= 0),
  cumulative_capacity  numeric(18,3) NOT NULL DEFAULT 0 CHECK (cumulative_capacity >= 0),
  updated_at           timestamptz NOT NULL,
  version              integer NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, counter_key)
);

-- Uliveti: categoria d'emissione immutabile (NULL = bene legacy anteriore alla v3.5.5, nessun contatore).
ALTER TABLE orchards ADD COLUMN IF NOT EXISTS land_category_id text;
