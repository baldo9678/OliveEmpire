-- M06 prima tranche (motore 3.5.22, Balance 3.5.22.5): inserzioni P2P individuali scelte manualmente, contratti di
-- compravendita con fasi separate (accettazione e prenotazioni, partenza con regolamento, trasporto, consegna),
-- contenitori ceduti o a rendere con obbligo di reso. Nessun parametro nuovo; le tratte senza matrice delle distanze
-- (P0-09) restano bloccate dal servizio.

-- Merce in viaggio: ubicazione di transito dell'acquirente (non utilizzabile, nessun posto pallet).
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_type_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_type_check
  CHECK (type IN ('field_buffer','facility_warehouse','silo','npc_depot','container','agri_depot','inox_tank','mensa_silo','intake_queue','site_warehouse','transit'));

-- Inserzioni P2P: un lotto, quantità offerta e residua nell'unità del lotto, prezzo libero per unità, nessuna scadenza.
CREATE TABLE mkt_listings (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  lot_id           uuid NOT NULL REFERENCES inventory_lots(id),
  goods_kind       text NOT NULL CHECK (goods_kind IN ('fresh','bulk_container','packaged','packaging')),
  step_qty         numeric(20,6) NOT NULL CHECK (step_qty > 0),
  offered_qty      numeric(20,6) NOT NULL CHECK (offered_qty > 0),
  remaining_qty    numeric(20,6) NOT NULL CHECK (remaining_qty >= 0 AND remaining_qty <= offered_qty),
  unit_price_eur   numeric(14,4) NOT NULL CHECK (unit_price_eur > 0),
  container_terms  text CHECK (container_terms IN ('ceded','returnable')),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','sold_out','withdrawn')),
  created_at       timestamptz NOT NULL,
  updated_at       timestamptz NOT NULL,
  version          integer NOT NULL DEFAULT 0,
  idempotency_key  text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX mkt_listings_open ON mkt_listings(world_id, status, unit_price_eur, created_at);
CREATE UNIQUE INDEX mkt_listings_one_active_per_lot ON mkt_listings(lot_id) WHERE status = 'active';
CREATE TRIGGER mkt_listings_engine BEFORE INSERT ON mkt_listings FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Contratti di compravendita P2P: snapshot di prezzo, quantità, trasporto, commissione e versione del Balance.
CREATE TABLE mkt_contracts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  listing_id        uuid NOT NULL REFERENCES mkt_listings(id),
  seller_company_id uuid NOT NULL REFERENCES companies(id),
  buyer_company_id  uuid NOT NULL REFERENCES companies(id),
  seller_lot_id     uuid NOT NULL REFERENCES inventory_lots(id),
  buyer_lot_id      uuid REFERENCES inventory_lots(id),
  dest_site_id      uuid NOT NULL REFERENCES ind_sites(id),
  quantity          numeric(20,6) NOT NULL CHECK (quantity > 0),
  unit_price_eur    numeric(14,4) NOT NULL,
  goods_eur         numeric(16,2) NOT NULL,
  freight_eur       numeric(16,2) NOT NULL,
  fee_eur           numeric(16,2) NOT NULL,
  total_eur         numeric(16,2) NOT NULL,
  freight           jsonb NOT NULL,
  snapshot          jsonb NOT NULL,
  container_id      uuid REFERENCES pkg_containers(id),
  container_terms   text CHECK (container_terms IN ('ceded','returnable')),
  status            text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','in_transit','delivered')),
  accepted_at       timestamptz NOT NULL,
  departed_at       timestamptz,
  arrive_at         timestamptz,
  delivered_at      timestamptz,
  balance_version   text NOT NULL,
  idempotency_key   text NOT NULL,
  UNIQUE (buyer_company_id, idempotency_key),
  CHECK (seller_company_id <> buyer_company_id)
);
CREATE INDEX mkt_contracts_buyer ON mkt_contracts(buyer_company_id, status);
CREATE INDEX mkt_contracts_seller ON mkt_contracts(seller_company_id, status);
CREATE TRIGGER mkt_contracts_engine BEFORE INSERT ON mkt_contracts FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Contenitori: ubicazione d'origine del proprietario (quella corrente cambia con la custodia o la proprietà).
ALTER TABLE pkg_containers ADD COLUMN home_location_id uuid REFERENCES storage_locations(id);
UPDATE pkg_containers SET home_location_id = location_id WHERE home_location_id IS NULL;
-- Obblighi di reso da contratto: in attesa dello svuotamento presso la controparte, poi slot del giovedì.
ALTER TABLE pkg_container_returns DROP CONSTRAINT pkg_container_returns_status_check;
ALTER TABLE pkg_container_returns ADD CONSTRAINT pkg_container_returns_status_check CHECK (status IN ('awaiting_empty','scheduled','returned','blocked'));
ALTER TABLE pkg_container_returns ALTER COLUMN due_at DROP NOT NULL;
ALTER TABLE pkg_container_returns ALTER COLUMN slot_at DROP NOT NULL;
ALTER TABLE pkg_container_returns ADD COLUMN contract_id uuid REFERENCES mkt_contracts(id);
ALTER TABLE pkg_container_returns ADD CONSTRAINT pkg_container_returns_slot CHECK (status = 'awaiting_empty' OR (due_at IS NOT NULL AND slot_at IS NOT NULL));

-- Un contenitore in viaggio (contratto P2P) non è in nessuna sede: ubicazione in litri o kg senza `site_ref` finché arriva.
ALTER TABLE storage_locations DROP CONSTRAINT storage_locations_unit_check;
ALTER TABLE storage_locations ADD CONSTRAINT storage_locations_unit_check
  CHECK ((type IN ('silo','inox_tank')) = (unit = 'l') OR (type = 'container' AND unit IN ('l','kg')));
