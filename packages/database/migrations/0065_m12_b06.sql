-- M12-B06 — Implementazioni di regole già approvate. Additiva e compatibile: nessuna riga esistente cancellata o modificata.
-- 1) DEC-256 parte B: offerta NPC di semilavorati da mensa (kg di semilavorato; il tetto distrettuale resta in olive equivalenti).
ALTER TABLE alpha_npc_offer_pools DROP CONSTRAINT IF EXISTS alpha_npc_offer_pools_product_check;
ALTER TABLE alpha_npc_offer_pools ADD CONSTRAINT alpha_npc_offer_pools_product_check CHECK (product IN ('fresh_oil','fresh_table','bulk_oil','table_semi'));
COMMENT ON COLUMN alpha_npc_offer_pools.o0_kg IS 'Riserva iniziale: kg per il fresco e per i semilavorati, L per lo sfuso (DEC-256; il tetto distrettuale è consumato in kg di olive equivalenti)';

-- 2) N12 — P0-09 diagonale (prima fascia, sandbox): trasferimento di confezionati fra sedi della stessa azienda nello stesso
--    distretto, con partenza, merce in viaggio, arrivo e posti di destinazione riservati. Nessuna distanza inventata.
CREATE TABLE IF NOT EXISTS ind_site_transfers (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  from_site_id     uuid NOT NULL REFERENCES ind_sites(id),
  to_site_id       uuid NOT NULL REFERENCES ind_sites(id),
  source_lot_id    uuid NOT NULL REFERENCES inventory_lots(id),
  transit_lot_id   uuid REFERENCES inventory_lots(id),
  units            integer NOT NULL CHECK (units > 0),
  quantity         numeric(20,6) NOT NULL CHECK (quantity > 0),
  pallet_eq        integer NOT NULL CHECK (pallet_eq > 0),
  places           integer NOT NULL CHECK (places >= 0),
  freight_eur      numeric(20,2) NOT NULL CHECK (freight_eur >= 0),
  minutes          integer NOT NULL CHECK (minutes >= 0),
  status           text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','delivered')),
  departed_at      timestamptz NOT NULL,
  arrive_at        timestamptz NOT NULL,
  delivered_at     timestamptz,
  idempotency_key  text NOT NULL,
  CHECK (from_site_id <> to_site_id),
  UNIQUE (company_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ind_site_transfers_company ON ind_site_transfers(company_id, status, departed_at);

-- 3) N12 — reso dei contenitori: rientro con tempo di viaggio (nessun teletrasporto). Nuovo stato dell'obbligo.
ALTER TABLE pkg_container_returns DROP CONSTRAINT IF EXISTS pkg_container_returns_status_check;
ALTER TABLE pkg_container_returns ADD CONSTRAINT pkg_container_returns_status_check CHECK (status IN ('awaiting_empty','scheduled','in_transit','returned','blocked'));
ALTER TABLE pkg_container_returns ADD COLUMN IF NOT EXISTS arrive_at timestamptz;
ALTER TABLE pkg_container_returns ADD COLUMN IF NOT EXISTS freight_eur numeric(20,2);
ALTER TABLE pkg_container_events DROP CONSTRAINT IF EXISTS pkg_container_events_kind_check;
ALTER TABLE pkg_container_events ADD CONSTRAINT pkg_container_events_kind_check
  CHECK (kind IN ('purchased','filled','emptied','ceded','dispatched','returned','cleaning','cleaned','retired','return_blocked','return_departed'));
