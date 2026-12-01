-- M05-S01/S02 (motore 3.5.22): magazzino unico per sede, acquisto e stock del packaging, fusti e IBC individuali,
-- merce in transito in ingresso. Nessun parametro nuovo; le azioni dipendenti da P0-09, P0-18, P0-19 e P0-20 restano
-- bloccate dal servizio.

ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check
  CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot','inox_tank','mensa_silo','intake_queue','site_warehouse'));
-- Ubicazioni legate alla sede: magazzino unico (packaging e finiti pallettizzati) e contenitori individuali.
ALTER TABLE storage_locations ADD COLUMN site_ref uuid REFERENCES ind_sites(id);
CREATE UNIQUE INDEX storage_locations_site_warehouse ON storage_locations(site_ref) WHERE type = 'site_warehouse';

-- Ordini di packaging a fornitore NPC: cassa prenotata all'ordine, pagamento e ingresso a magazzino alla consegna.
CREATE TABLE pkg_orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  site_id           uuid NOT NULL REFERENCES ind_sites(id),
  sku               text NOT NULL,
  units             integer NOT NULL CHECK (units > 0),
  supplier_tier     text NOT NULL,
  total_eur         numeric(14,2) NOT NULL CHECK (total_eur > 0),
  places            integer NOT NULL CHECK (places >= 0),
  quote             jsonb NOT NULL,
  ordered_at        timestamptz NOT NULL,
  deliver_at        timestamptz NOT NULL,
  status            text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','delivered')),
  lot_id            uuid REFERENCES inventory_lots(id),
  idempotency_key   text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX pkg_orders_site ON pkg_orders(site_id, status);
CREATE TRIGGER pkg_orders_engine BEFORE INSERT ON pkg_orders FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Fusti (PK04) e IBC (PK08) individuali: proprietà, contenuto, riusi e storia; all'esterno implicito (nessun posto pallet).
CREATE TABLE pkg_containers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  site_id           uuid NOT NULL REFERENCES ind_sites(id),
  format_id         text NOT NULL CHECK (format_id IN ('PK04','PK08')),
  serial            bigserial UNIQUE,
  status            text NOT NULL DEFAULT 'empty' CHECK (status IN ('empty','full','in_transit','ceded','retired')),
  location_id       uuid NOT NULL UNIQUE REFERENCES storage_locations(id),
  purchase_eur      numeric(14,4) NOT NULL CHECK (purchase_eur >= 0),
  book_value        numeric(14,4) NOT NULL CHECK (book_value >= 0),
  uses              integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  order_id          uuid REFERENCES pkg_orders(id),
  acquired_at       timestamptz NOT NULL,
  version           integer NOT NULL DEFAULT 0
);
CREATE INDEX pkg_containers_site ON pkg_containers(site_id, format_id, status, acquired_at);
CREATE TABLE pkg_container_events (
  id                bigserial PRIMARY KEY,
  container_id      uuid NOT NULL REFERENCES pkg_containers(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  at                timestamptz NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('purchased','filled','emptied','ceded','returned','cleaned','retired')),
  lot_id            uuid REFERENCES inventory_lots(id),
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX pkg_container_events_c ON pkg_container_events(container_id, at);

-- Le ubicazioni dei contenitori individuali hanno l'unità del contenuto (IBC in litri, fusti in kg).
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_unit_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_unit_check
  CHECK ((type IN ('silo','inox_tank')) = (unit = 'l') OR (type = 'container' AND site_ref IS NOT NULL AND unit IN ('l','kg')));
