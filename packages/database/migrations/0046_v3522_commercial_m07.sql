-- M07-S01 (Master §10): catalogo commerciale aziendale. Una referenza è attivabile solo se prevista nel registro
-- (`packaging.allowed_channels_by_reference`) e presente come prodotto reale nel magazzino dell'azienda; prezzo per
-- confezione libero e positivo, canali sottoinsieme di quelli ammessi. Nessuna vendita promessa: il catalogo non crea
-- domanda né ordini.
CREATE TABLE com_catalog_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id       uuid NOT NULL REFERENCES worlds(id),
  company_id     uuid NOT NULL REFERENCES companies(id),
  reference_key  text NOT NULL,
  status         text NOT NULL CHECK (status IN ('active','inactive')),
  unit_price_eur numeric(14,4) NOT NULL CHECK (unit_price_eur > 0),
  channels       text[] NOT NULL CHECK (cardinality(channels) >= 1),
  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL,
  UNIQUE (company_id, reference_key)
);
CREATE TRIGGER com_catalog_items_engine BEFORE INSERT ON com_catalog_items FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
