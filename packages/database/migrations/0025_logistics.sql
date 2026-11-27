-- v3.5.3 consolidato §13 — logistica: merce in transito (non utilizzabile, spazio di destinazione già riservato), spedizioni
-- con arrivo programmato al minuto e idempotente, mezzi propri.
ALTER TYPE lot_status ADD VALUE IF NOT EXISTS 'in_transit';

CREATE TABLE shipments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  kind             text NOT NULL CHECK (kind IN ('internal_local','farm_direct','commercial')),
  source           text NOT NULL,
  source_ref       text,
  from_region      text NOT NULL,
  to_location_id   uuid NOT NULL REFERENCES storage_locations(id),
  distance_km      integer NOT NULL CHECK (distance_km >= 0),
  pallets          integer NOT NULL DEFAULT 0 CHECK (pallets >= 0),
  own_pallets      integer NOT NULL DEFAULT 0 CHECK (own_pallets >= 0),
  vehicle_asset_id uuid,
  cost             numeric(14,2) NOT NULL CHECK (cost >= 0),
  lot_ids          uuid[] NOT NULL,
  merge_into       jsonb NOT NULL DEFAULT '{}'::jsonb,
  depart_at        timestamptz NOT NULL,
  arrive_at        timestamptz NOT NULL,
  vehicle_free_at  timestamptz,
  status           text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','arrived')),
  arrived_at       timestamptz,
  UNIQUE (world_id, source, source_ref)
);
CREATE INDEX shipments_company ON shipments(company_id, status);
CREATE INDEX shipments_vehicle ON shipments(vehicle_asset_id) WHERE vehicle_asset_id IS NOT NULL;
