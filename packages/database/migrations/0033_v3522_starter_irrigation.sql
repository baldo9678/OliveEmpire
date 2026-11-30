-- M03: recepimento di DEC-012 e MIG-DISC-07 (concessione starter) e P0-02 (installazione irrigua), Balance 3.5.22.1.
-- Solo mondi 3.5.22 (trigger assert_world_engine_v3522): nessun effetto sul motore legacy.

-- 1) Appezzamento da concessione dal registro: non è uno SKU del catalogo, quindi `sku` può mancare solo per la concessione.
ALTER TABLE agri_plots ALTER COLUMN sku DROP NOT NULL;
ALTER TABLE agri_plots ADD CONSTRAINT agri_plots_sku_origin CHECK (origin = 'starter_grant' OR sku IS NOT NULL);
ALTER TABLE agri_plots ADD CONSTRAINT agri_plots_grant_no_purchase CHECK (origin <> 'starter_grant' OR purchase_id IS NULL);

CREATE OR REPLACE FUNCTION agri_plots_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agri_plots: i terreni non si cancellano'; END IF;
  IF NEW.id <> OLD.id OR NEW.world_id <> OLD.world_id OR NEW.district_id <> OLD.district_id OR NEW.sku IS DISTINCT FROM OLD.sku
     OR NEW.cultivar <> OLD.cultivar OR NEW.tech <> OLD.tech OR NEW.ha <> OLD.ha OR NEW.purchase_age <> OLD.purchase_age
     OR NEW.acquired_season_no <> OLD.acquired_season_no OR NEW.origin <> OLD.origin
     OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id THEN
    RAISE EXCEPTION 'agri_plots: identità del terreno immutabile';
  END IF;
  RETURN NEW;
END; $$;

-- Una sola concessione starter per azienda, garantita dal database oltre che dal servizio.
CREATE UNIQUE INDEX agri_plots_one_starter_per_company ON agri_plots(company_id) WHERE origin = 'starter_grant';

-- 2) Registro append-only delle concessioni: chiave naturale = azienda, quindi nessuna duplicazione possibile.
CREATE TABLE starter_grants (
  company_id           uuid PRIMARY KEY REFERENCES companies(id),
  world_id             uuid NOT NULL REFERENCES worlds(id),
  balance_version_id   uuid NOT NULL REFERENCES balance_versions(id),
  district_id          text NOT NULL,
  cultivar             text NOT NULL,
  tech                 text NOT NULL CHECK (tech IN ('T','I','S')),
  ha                   numeric(12,4) NOT NULL CHECK (ha > 0),
  initial_age          integer NOT NULL CHECK (initial_age >= 0),
  kind                 text NOT NULL CHECK (kind IN ('catalog_sku','registry_grant')),
  sku                  text,
  plot_id              uuid NOT NULL UNIQUE REFERENCES agri_plots(id),
  season_no            integer NOT NULL CHECK (season_no >= 1),
  -- Valore contabile di apertura: la concessione è gratuita, nessuna scrittura di ledger (costo storico nullo, DEC-024 da confermare).
  book_value_eur       numeric(18,2) NOT NULL DEFAULT 0,
  -- Solo informativo (ha × prezzo base dello SKU di riferimento): non è un valore contabile né bancario.
  reference_value_eur  numeric(18,2),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'catalog_sku') = (sku IS NOT NULL))
);
CREATE TRIGGER starter_grants_engine BEFORE INSERT ON starter_grants FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
CREATE FUNCTION starter_grants_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'starter_grants è append-only'; END; $$;
CREATE TRIGGER starter_grants_guard BEFORE UPDATE OR DELETE ON starter_grants FOR EACH ROW EXECUTE FUNCTION starter_grants_append_only();

-- 3) Impianto irriguo del terreno (cespite del terreno, Master §4): un solo impianto per terreno.
CREATE TABLE agri_irrigation (
  plot_id            uuid PRIMARY KEY REFERENCES agri_plots(id),
  world_id           uuid NOT NULL REFERENCES worlds(id),
  company_id         uuid NOT NULL REFERENCES companies(id),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  status             text NOT NULL DEFAULT 'installing' CHECK (status IN ('installing','installed')),
  idempotency_key    text NOT NULL,
  ha                 numeric(12,4) NOT NULL CHECK (ha > 0),
  capex_eur          numeric(18,2) NOT NULL CHECK (capex_eur > 0),
  duration_real_h    numeric(12,4) NOT NULL CHECK (duration_real_h > 0),
  started_at         timestamptz NOT NULL,
  ready_at           timestamptz NOT NULL CHECK (ready_at > started_at),
  installed_at       timestamptz,
  event_id           uuid,
  journal_entry_id   uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key),
  CHECK ((status = 'installed') = (installed_at IS NOT NULL))
);
CREATE INDEX agri_irrigation_company ON agri_irrigation(company_id);
CREATE TRIGGER agri_irrigation_engine BEFORE INSERT ON agri_irrigation FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
CREATE FUNCTION agri_irrigation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agri_irrigation: gli impianti non si cancellano'; END IF;
  IF NEW.plot_id <> OLD.plot_id OR NEW.company_id <> OLD.company_id OR NEW.capex_eur <> OLD.capex_eur OR NEW.ha <> OLD.ha
     OR NEW.duration_real_h <> OLD.duration_real_h OR NEW.started_at <> OLD.started_at OR NEW.ready_at <> OLD.ready_at
     OR NEW.balance_version_id <> OLD.balance_version_id OR NEW.idempotency_key <> OLD.idempotency_key THEN
    RAISE EXCEPTION 'agri_irrigation: dati dell''installazione immutabili';
  END IF;
  IF OLD.status = 'installed' THEN RAISE EXCEPTION 'agri_irrigation: impianto già installato'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER agri_irrigation_guard BEFORE UPDATE OR DELETE ON agri_irrigation FOR EACH ROW EXECUTE FUNCTION agri_irrigation_guard();
