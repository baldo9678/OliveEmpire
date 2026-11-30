-- M01 (migrazione v3.5.22): fondamenta condivise del motore 3.5.22. Migrazione additiva: nessuna tabella o
-- dato legacy viene modificato nei contenuti; i vincoli legacy restano validi per i mondi del motore legacy.

-- 1. Aziende dei mondi v3.5.22: la sede è definita dai distretti del Balance JSON (M04), non dalle regioni
--    del catalogo legacy. La regione resta obbligatoria per i mondi legacy (trigger).
ALTER TABLE companies ALTER COLUMN headquarters_region_id DROP NOT NULL;

CREATE FUNCTION companies_region_by_engine() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE eng text;
BEGIN
  SELECT engine_version INTO eng FROM worlds WHERE id = NEW.world_id;
  IF eng = 'legacy' AND NEW.headquarters_region_id IS NULL THEN
    RAISE EXCEPTION 'Azienda di un mondo legacy senza regione di sede';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER companies_region_by_engine BEFORE INSERT OR UPDATE OF headquarters_region_id, world_id ON companies
  FOR EACH ROW EXECUTE FUNCTION companies_region_by_engine();

-- Le tabelle seguenti appartengono al solo motore 3.5.22.
CREATE FUNCTION assert_world_engine_v3522() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM worlds WHERE id = NEW.world_id AND engine_version = '3.5.22') THEN
    RAISE EXCEPTION '% ammessa solo per mondi del motore 3.5.22', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Prenotazione delle risorse (Master §5: lock per appezzamento/porzione, trattore, attrezzo, squadra; §6 macchine).
--    Nessuna risorsa può avere due prenotazioni attive sovrapposte nel tempo.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE resource_bookings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL,
  company_id   uuid NOT NULL,
  resource_key text NOT NULL CHECK (length(resource_key) BETWEEN 3 AND 200),
  period       tstzrange NOT NULL CHECK (NOT isempty(period) AND lower_inc(period) AND NOT upper_inc(period)),
  source_type  text NOT NULL,
  source_id    text NOT NULL,
  state        text NOT NULL DEFAULT 'active' CHECK (state IN ('active','released','completed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, resource_key, source_type, source_id),
  CONSTRAINT resource_bookings_no_overlap EXCLUDE USING gist (company_id WITH =, resource_key WITH =, period WITH &&) WHERE (state = 'active')
);
CREATE INDEX resource_bookings_source_idx ON resource_bookings(company_id, source_type, source_id);
CREATE TRIGGER resource_bookings_engine BEFORE INSERT ON resource_bookings FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- 3. Riserve di inventario per fonte (Master §18 «inventory_reservation», «una riserva per medesima unità»):
--    la quantità riservata del lotto è sempre la somma delle riserve attive e non supera la giacenza.
CREATE TABLE inventory_reservations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL,
  lot_id      uuid NOT NULL REFERENCES inventory_lots(id),
  source_type text NOT NULL,
  source_id   text NOT NULL,
  quantity    numeric(20,6) NOT NULL CHECK (quantity >= 0),
  state       reservation_state NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (lot_id, source_type, source_id),
  CHECK (state <> 'active' OR quantity > 0)
);
CREATE TRIGGER inventory_reservations_engine BEFORE INSERT ON inventory_reservations FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
CREATE TRIGGER inventory_reservations_updated_at BEFORE UPDATE ON inventory_reservations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION inventory_reservations_apply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE delta numeric(20,6);
BEGIN
  delta := (CASE WHEN TG_OP <> 'DELETE' AND NEW.state = 'active' THEN NEW.quantity ELSE 0 END)
         - (CASE WHEN TG_OP <> 'INSERT' AND OLD.state = 'active' THEN OLD.quantity ELSE 0 END);
  IF TG_OP = 'UPDATE' AND NEW.lot_id <> OLD.lot_id THEN RAISE EXCEPTION 'Una riserva non cambia lotto'; END IF;
  IF delta <> 0 THEN
    UPDATE inventory_lots SET reserved_quantity = reserved_quantity + delta WHERE id = COALESCE(NEW.lot_id, OLD.lot_id);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER inventory_reservations_apply AFTER INSERT OR UPDATE OR DELETE ON inventory_reservations
  FOR EACH ROW EXECUTE FUNCTION inventory_reservations_apply();

-- 4. Job del motore con inizio/fine e delta operativo (Master §18), snapshot della versione del Balance (§1).
CREATE TABLE engine_jobs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL,
  company_id         uuid NOT NULL,
  kind               text NOT NULL,
  status             text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','cancelled')),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  start_at           timestamptz NOT NULL,
  end_at             timestamptz NOT NULL,
  rate_per_real_h    numeric(28,10) NOT NULL CHECK (rate_per_real_h > 0),
  total_qty          numeric(20,6) NOT NULL CHECK (total_qty > 0),
  unit               unit NOT NULL,
  produced_qty       numeric(20,6) NOT NULL DEFAULT 0,
  last_tick_at       timestamptz,
  payload            jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key    text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, idempotency_key),
  CHECK (end_at > start_at),
  CHECK (produced_qty >= 0 AND produced_qty <= total_qty),
  CHECK (status <> 'completed' OR produced_qty = total_qty)
);
CREATE TRIGGER engine_jobs_engine BEFORE INSERT ON engine_jobs FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Un tick è contabilizzato una sola volta: replay e recupero offline non duplicano output.
CREATE TABLE engine_job_ticks (
  job_id      uuid NOT NULL REFERENCES engine_jobs(id),
  tick_at     timestamptz NOT NULL,
  delta_qty   numeric(20,6) NOT NULL CHECK (delta_qty >= 0),
  cumulative  numeric(20,6) NOT NULL CHECK (cumulative >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, tick_at)
);
CREATE TRIGGER engine_job_ticks_immutable BEFORE UPDATE OR DELETE ON engine_job_ticks FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
