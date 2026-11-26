-- Aggiornamento v3.1 (catalogo 2.9.0): produzione artigianale e industriale delle olive da mensa.
-- Silos in vetroresina e fusti alimentari riutilizzabili come contenitori multifunzione: carico,
-- deamarizzazione, maturazione e conservazione nello stesso contenitore (§2), con stati, lavori per
-- contenitore e pulizia prima del riuso. Ogni contenitore è un'ubicazione propria (lotti, genealogia,
-- movimenti e contabilità restano quelli esistenti); i fusti stanno nel magazzino dello stabilimento e
-- ne occupano lo spazio (tara + olive + liquido), i silos occupano superficie come le macchine.
--
-- Decisione del proprietario (26/11/2026): i salvataggi esistenti non si conservano. Nessuna conversione
-- delle vecchie vasche: la demo riparte da zero al cambio di catalogo e l'API rifiuta mondi su versioni precedenti.

ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container'));
-- Fusti: ubicazione dentro il magazzino dello stabilimento (lo spazio occupato si somma al magazzino).
ALTER TABLE storage_locations ADD COLUMN IF NOT EXISTS parent_location_id uuid REFERENCES storage_locations(id);

CREATE TYPE container_state AS ENUM ('EMPTY_CLEAN','RAW_STORED','DEBITTERING','DEBITTERED','CURING','CURED_STORED','EMPTY_DIRTY','CLEANING');

CREATE TABLE container_instances (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL,
  company_id         uuid NOT NULL,
  facility_id        uuid NOT NULL,
  kind               text NOT NULL CHECK (kind IN ('tank','drum')),
  type_code          text NOT NULL,
  variant            text NOT NULL,
  -- Silos: cespite installato (superficie, usura, manutenzione, ammortamento). Fusti: nessun cespite.
  asset_id           uuid UNIQUE REFERENCES company_assets(id),
  location_id        uuid NOT NULL UNIQUE REFERENCES storage_locations(id),
  seq                integer NOT NULL,
  useful_capacity_kg numeric(14,3) NOT NULL CHECK (useful_capacity_kg > 0),
  gross_volume_l     numeric(14,3) NOT NULL CHECK (gross_volume_l >= useful_capacity_kg),
  tare_kg            numeric(10,3) NOT NULL DEFAULT 0 CHECK (tare_kg >= 0),
  liquid_compatible  boolean NOT NULL DEFAULT true,
  operating_factor   numeric(6,3) NOT NULL CHECK (operating_factor > 0),
  state              container_state NOT NULL DEFAULT 'EMPTY_CLEAN',
  liquid_l           numeric(14,3) NOT NULL DEFAULT 0 CHECK (liquid_l >= 0),
  -- Fusti: valore a magazzino imballaggi riutilizzabili (1230), valorizzato una sola volta all'acquisto.
  book_value         numeric(18,2) NOT NULL DEFAULT 0 CHECK (book_value >= 0),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold','packed','removed')),
  -- Operazione che ha riservato il contenitore (carico o fase in corso): nessun secondo lotto.
  operation_id       uuid REFERENCES operations(id),
  acquired_at        timestamptz NOT NULL,
  released_at        timestamptz,
  FOREIGN KEY (facility_id, company_id) REFERENCES facilities(id, company_id),
  CHECK ((kind = 'tank') = (asset_id IS NOT NULL))
);
CREATE INDEX container_instances_facility_idx ON container_instances(facility_id, kind, variant, state) WHERE status = 'active';
CREATE UNIQUE INDEX container_instances_seq_uq ON container_instances(facility_id, kind, seq);

-- Fasi per contenitore (sottolotto con timer proprio), con costi e quantità.
CREATE TABLE container_jobs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id   uuid NOT NULL REFERENCES operations(id),
  container_id   uuid NOT NULL REFERENCES container_instances(id),
  phase          text NOT NULL CHECK (phase IN ('table_load','debittering','fermentation','container_cleaning')),
  input_lot_id   uuid REFERENCES inventory_lots(id),
  output_lot_id  uuid REFERENCES inventory_lots(id),
  kg_in          numeric(14,3) NOT NULL DEFAULT 0 CHECK (kg_in >= 0),
  kg_out         numeric(14,3) NOT NULL DEFAULT 0 CHECK (kg_out >= 0),
  fresh_basis_kg numeric(14,3) NOT NULL DEFAULT 0 CHECK (fresh_basis_kg >= 0),
  input_quality  numeric(8,4),
  cost           numeric(18,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  cost_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running','paused','completed','cancelled')),
  started_at     timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  completed_at   timestamptz,
  UNIQUE (operation_id, container_id)
);
-- Un solo lavoro attivo per contenitore.
CREATE UNIQUE INDEX container_jobs_active_uq ON container_jobs(container_id) WHERE status IN ('running','paused');

-- Il contenitore svuotato (prelievo, vendita, lavorazione) torna sporco: da pulire prima del riuso.
-- Trigger nello stesso commit dello svuotamento, qualunque sia il percorso che lo consuma.
CREATE FUNCTION container_emptied() RETURNS trigger AS $$
BEGIN
  IF NEW.status <> 'available' OR NEW.quantity <= 0 THEN
    UPDATE container_instances c SET state = 'EMPTY_DIRTY', liquid_l = 0
     WHERE c.location_id = NEW.location_id AND c.status = 'active'
       AND c.state IN ('RAW_STORED','DEBITTERED','CURED_STORED')
       AND NOT EXISTS (SELECT 1 FROM inventory_lots l WHERE l.location_id = NEW.location_id AND l.status = 'available' AND l.quantity > 0 AND l.id <> NEW.id);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER inventory_lots_container_emptied AFTER UPDATE OF quantity, status ON inventory_lots
  FOR EACH ROW WHEN (NEW.status <> 'available' OR NEW.quantity <= 0) EXECUTE FUNCTION container_emptied();
