-- M03-S01/S02 (migrazione v3.5.22): terreni, acquisti NPC, stato agronomico persistente e base dei passaggi agricoli.
-- Additiva: nessuna tabella legacy (land_plots, world_district_land, land_quotes, ...) viene letta o modificata.
-- Tutte le tabelle ammettono solo mondi del motore 3.5.22 (trigger assert_world_engine_v3522).

-- Registro dei terreni: un appezzamento nasce solo da un acquisto registrato (purchase_id UNIQUE → nessuna doppia
-- assegnazione) o da una concessione starter (bloccata finché DEC-012/MIG-DISC-07 non sono approvate).
CREATE TABLE agri_plots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id          uuid NOT NULL REFERENCES worlds(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  district_id       text NOT NULL,
  sku               text NOT NULL,
  cultivar          text NOT NULL,
  tech              text NOT NULL CHECK (tech IN ('T','I','S')),
  purchase_age      integer NOT NULL CHECK (purchase_age >= 0),
  ha                numeric(12,4) NOT NULL CHECK (ha > 0),
  acquired_season_no integer NOT NULL CHECK (acquired_season_no >= 1),
  acquired_at       timestamptz NOT NULL,
  origin            text NOT NULL CHECK (origin IN ('npc_purchase','starter_grant')),
  purchase_id       uuid UNIQUE,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agri_plots_company ON agri_plots(company_id, district_id);
CREATE INDEX agri_plots_district ON agri_plots(world_id, district_id);
CREATE TRIGGER agri_plots_engine BEFORE INSERT ON agri_plots FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Identità dell'appezzamento immutabile (stessa superficie, cultivar, sistema, distretto per tutta la vita; Master §3).
CREATE FUNCTION agri_plots_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agri_plots: i terreni non si cancellano'; END IF;
  IF NEW.id <> OLD.id OR NEW.world_id <> OLD.world_id OR NEW.district_id <> OLD.district_id OR NEW.sku <> OLD.sku
     OR NEW.cultivar <> OLD.cultivar OR NEW.tech <> OLD.tech OR NEW.ha <> OLD.ha OR NEW.purchase_age <> OLD.purchase_age
     OR NEW.acquired_season_no <> OLD.acquired_season_no OR NEW.origin <> OLD.origin
     OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id THEN
    RAISE EXCEPTION 'agri_plots: identità del terreno immutabile';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER agri_plots_guard BEFORE UPDATE OR DELETE ON agri_plots FOR EACH ROW EXECUTE FUNCTION agri_plots_immutable();

-- Stato agronomico persistente (salute, fertilità, riserve biologiche). Conservato tra annate: l'età è derivata
-- (età di acquisto + annate trascorse) e non richiede scritture; le dinamiche dipendenti da clima/raccolto sono M03-S03+.
CREATE TABLE agri_plot_state (
  plot_id         uuid PRIMARY KEY REFERENCES agri_plots(id),
  health          numeric(7,5) NOT NULL CHECK (health BETWEEN 0 AND 1),
  fertility       numeric(7,5) NOT NULL CHECK (fertility BETWEEN 0 AND 1),
  reserves        numeric(9,3) NOT NULL CHECK (reserves >= 0),
  state_season_no integer NOT NULL CHECK (state_season_no >= 1),
  version         integer NOT NULL DEFAULT 1,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Libro dei contatori per distretto: ettari controllati da tutti i giocatori. Riga di lock per l'acquisto (S e cap).
CREATE TABLE district_land_ledger (
  world_id      uuid NOT NULL REFERENCES worlds(id),
  district_id   text NOT NULL,
  controlled_ha numeric(14,4) NOT NULL DEFAULT 0 CHECK (controlled_ha >= 0),
  version       integer NOT NULL DEFAULT 0,
  PRIMARY KEY (world_id, district_id)
);
CREATE TRIGGER district_land_ledger_engine BEFORE INSERT ON district_land_ledger FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

-- Contatore personale storico per SKU (cultivar, tecnologia, età originaria, superficie): mai azzerato né ridotto
-- da vendita, passaggio di distretto o rinnovo (Master §3).
CREATE TABLE land_sku_counters (
  company_id uuid NOT NULL REFERENCES companies(id),
  sku        text NOT NULL,
  count      integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (company_id, sku)
);
CREATE FUNCTION land_counter_monotonic() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.count < OLD.count THEN RAISE EXCEPTION 'land_sku_counters: il contatore storico non diminuisce'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER land_sku_counters_guard BEFORE UPDATE ON land_sku_counters FOR EACH ROW EXECUTE FUNCTION land_counter_monotonic();

-- Storico degli acquisti NPC (append-only): prezzo, fee e stato dei contatori al momento del commit.
CREATE TABLE land_purchases (
  id                  uuid PRIMARY KEY,
  world_id            uuid NOT NULL REFERENCES worlds(id),
  company_id          uuid NOT NULL REFERENCES companies(id),
  idempotency_key     text NOT NULL,
  district_id         text NOT NULL,
  sku                 text NOT NULL,
  ha                  numeric(12,4) NOT NULL,
  count_before        integer NOT NULL,
  base_lot_eur        numeric(18,2) NOT NULL,
  count_factor        numeric(20,10) NOT NULL,
  district_factor     numeric(20,10) NOT NULL,
  price_eur           numeric(18,2) NOT NULL,
  fee_eur             numeric(18,2) NOT NULL,
  total_eur           numeric(18,2) NOT NULL,
  saturation_after    numeric(12,6) NOT NULL,
  company_share_after numeric(12,6) NOT NULL,
  season_no           integer NOT NULL,
  plot_id             uuid UNIQUE REFERENCES agri_plots(id),
  journal_entry_id    uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key),
  CHECK (total_eur = price_eur + fee_eur)
);
CREATE INDEX land_purchases_company ON land_purchases(company_id, created_at DESC);
CREATE TRIGGER land_purchases_engine BEFORE INSERT ON land_purchases FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
CREATE FUNCTION land_purchases_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'land_purchases è append-only'; END IF;
  -- unico aggiornamento ammesso: collegare plot e registrazione contabile una sola volta
  IF NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.price_eur <> OLD.price_eur OR NEW.fee_eur <> OLD.fee_eur
     OR NEW.sku <> OLD.sku OR NEW.count_before <> OLD.count_before
     OR (OLD.plot_id IS NOT NULL AND NEW.plot_id IS DISTINCT FROM OLD.plot_id)
     OR (OLD.journal_entry_id IS NOT NULL AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id) THEN
    RAISE EXCEPTION 'land_purchases è append-only';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER land_purchases_guard BEFORE UPDATE OR DELETE ON land_purchases FOR EACH ROW EXECUTE FUNCTION land_purchases_append_only();

-- Base dei passaggi agricoli (M03-S02): un passaggio per (terreno, annata, id passaggio). La programmazione
-- cumulativa multiprodotto è BLOCCATA da P0-26 (agriculture.cumulative_scheduler): nessuna riga viene creata finora.
CREATE TABLE agri_passes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL REFERENCES worlds(id),
  company_id   uuid NOT NULL REFERENCES companies(id),
  plot_id      uuid NOT NULL REFERENCES agri_plots(id),
  season_no    integer NOT NULL CHECK (season_no >= 1),
  pass_id      text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('fertilizer','phytosanitary','tillage','pruning','harvest')),
  status       text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','authorized','running','completed','cancelled')),
  window_start timestamptz,
  window_end   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plot_id, season_no, pass_id)
);
CREATE TRIGGER agri_passes_engine BEFORE INSERT ON agri_passes FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
