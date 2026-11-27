-- v3.5.5 D2 — mercato degli appezzamenti per categoria (migrazione additiva; i beni esistenti restano legacy).
-- Registro fisico per distretto: total = riserva NPC non piantata + coorti NPC piantate + ettari dei giocatori. Un acquisto
-- trasferisce ettari da una coorte NPC (stessa cultivar, tecnologia ed età), non crea superficie. starter_reserved_ha è la quota
-- delle coorti mature protetta per i futuri ingressi (v3.5.9 §4), che resta NPC e produce.
ALTER TYPE orchard_origin ADD VALUE IF NOT EXISTS 'renewal';
-- I codici cultivar del catalogo hanno il trattino basso (bella_cerignola): si allarga il controllo della 0027.
ALTER TABLE land_categories DROP CONSTRAINT IF EXISTS land_categories_id_check;
ALTER TABLE land_categories ADD CONSTRAINT land_categories_id_check CHECK (id ~ '^LAND:[a-z_]+:[TIS]:[0-9]+:(XS|S|M|L|XL)$');

CREATE TABLE IF NOT EXISTS world_district_land (
  world_id            uuid NOT NULL REFERENCES worlds(id),
  district_id         text NOT NULL,
  region_code         text NOT NULL,
  cultivar_code       text NOT NULL,
  total_ha            numeric(14,4) NOT NULL CHECK (total_ha > 0),
  npc_reserve_ha      numeric(14,4) NOT NULL CHECK (npc_reserve_ha >= 0),
  player_owned_ha     numeric(14,4) NOT NULL DEFAULT 0 CHECK (player_owned_ha >= 0),
  starter_reserved_ha numeric(14,4) NOT NULL DEFAULT 0 CHECK (starter_reserved_ha >= 0),
  seeded_season       integer NOT NULL,
  last_growth_season  integer NOT NULL,
  PRIMARY KEY (world_id, district_id)
);

CREATE TABLE IF NOT EXISTS npc_land_cohorts (
  world_id     uuid NOT NULL REFERENCES worlds(id),
  district_id  text NOT NULL,
  technology   text NOT NULL CHECK (technology IN ('traditional','intensive','superintensive')),
  birth_season integer NOT NULL,
  area_ha      numeric(14,4) NOT NULL CHECK (area_ha >= 0),
  PRIMARY KEY (world_id, district_id, technology, birth_season),
  FOREIGN KEY (world_id, district_id) REFERENCES world_district_land(world_id, district_id)
);

-- Preventivo server-authoritative con scadenza: prezzi marginali di ogni unità sul contatore fotografato.
CREATE TABLE IF NOT EXISTS land_quotes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL REFERENCES worlds(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  category_id   text NOT NULL,
  district_id   text NOT NULL,
  units         integer NOT NULL CHECK (units BETWEEN 1 AND 20),
  counter_from  integer NOT NULL CHECK (counter_from >= 0),
  lines         jsonb NOT NULL,
  total         numeric(20,2) NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','expired')),
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS land_quotes_company ON land_quotes(company_id, created_at DESC);

ALTER TABLE land_plots ADD COLUMN IF NOT EXISTS district_id text;
CREATE INDEX IF NOT EXISTS land_plots_district ON land_plots(world_id, district_id) WHERE district_id IS NOT NULL;
-- Rinnovo (§3): l'uliveto rinnovato non è lavorabile fino a renewal_until.
ALTER TABLE orchards ADD COLUMN IF NOT EXISTS renewal_until timestamptz;
