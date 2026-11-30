-- M03-S06/S07/S08 (motore 3.5.22): rinnovo degli impianti e conferimento delle olive raccolte.
-- Nessuna destinazione industriale o commerciale è creata qui: arrivano con M04 (stabilimenti) e M06/M09 (mercato).

-- 1. Rinnovo (Master §3): stessa identità del terreno; nuova età biologica dal registro a partire dall'annata del rinnovo.
ALTER TABLE agri_plot_state ADD COLUMN renewed_season_no integer, ADD COLUMN renewal_age integer CHECK (renewal_age IS NULL OR renewal_age >= 0),
  ADD CONSTRAINT agri_plot_state_renewal_pair CHECK ((renewed_season_no IS NULL) = (renewal_age IS NULL));

CREATE TABLE agri_renewals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  plot_id          uuid NOT NULL REFERENCES agri_plots(id),
  season_no        integer NOT NULL,
  ha               numeric(12,4) NOT NULL CHECK (ha > 0),
  cost_eur         numeric(14,2) NOT NULL CHECK (cost_eur > 0),
  duration_real_h  numeric(12,4) NOT NULL CHECK (duration_real_h > 0),
  age_before       integer NOT NULL,
  age_after        integer NOT NULL,
  started_at       timestamptz NOT NULL,
  ready_at         timestamptz NOT NULL CHECK (ready_at > started_at),
  status           text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed')),
  completed_at     timestamptz,
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  idempotency_key  text NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
CREATE UNIQUE INDEX agri_renewals_one_running ON agri_renewals(plot_id) WHERE status = 'running';
CREATE TRIGGER agri_renewals_engine BEFORE INSERT ON agri_renewals FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- 2. Conferimento: trasferimenti dei lotti di olive fresche verso una destinazione (massa e costo storico conservati).
CREATE TABLE agri_fresh_transfers (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  destination     text NOT NULL,
  from_lot_id     uuid NOT NULL REFERENCES inventory_lots(id),
  to_lot_id       uuid NOT NULL REFERENCES inventory_lots(id),
  kg              numeric(20,6) NOT NULL CHECK (kg > 0),
  book_value      numeric(20,4) NOT NULL CHECK (book_value >= 0),
  quality_before  numeric(8,4) NOT NULL,
  quality_after   numeric(8,4) NOT NULL,
  transferred_at  timestamptz NOT NULL,
  UNIQUE (from_lot_id)
);
CREATE TRIGGER agri_fresh_transfers_engine BEFORE INSERT ON agri_fresh_transfers FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
