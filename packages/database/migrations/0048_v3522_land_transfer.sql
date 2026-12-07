-- M07-S02 (decisione del proprietario 2026-12-02): cessione P2P dei terreni acquistati, procedura di subentro approvata.
-- La concessione starter resta non cedibile (origin = 'starter_grant'). Nessuna nuova scadenza, interesse o penale.

-- Asta dei terreni: nuovo tipo d'asset (commissione `market.p2p_fee_land` dal registro).
ALTER TABLE mkt_auctions DROP CONSTRAINT mkt_auctions_asset_type_check;
ALTER TABLE mkt_auctions ADD CONSTRAINT mkt_auctions_asset_type_check CHECK (asset_type IN ('agri_machine','site','agri_plot'));

-- Valori di libro per appezzamento: il conto 1500 è aggregato; la cessione ha bisogno della quota del singolo terreno.
-- NULL = valore originario (acquisto NPC: land_purchases.total_eur; starter: 0). Valorizzato solo da una cessione P2P.
ALTER TABLE agri_plots
  ADD COLUMN land_book_eur numeric(14,2) CHECK (land_book_eur IS NULL OR land_book_eur >= 0),
  -- rinnovi capitalizzati (1510, non ammortizzati) passati con il terreno; i rinnovi successivi si sommano
  ADD COLUMN renewal_book_eur numeric(14,2) CHECK (renewal_book_eur IS NULL OR renewal_book_eur >= 0),
  ADD COLUMN owner_since_at timestamptz,
  ADD COLUMN transfers integer NOT NULL DEFAULT 0 CHECK (transfers >= 0);

-- Impianto irriguo ceduto con il terreno. `capex_eur` resta il costo fisico d'installazione (immutabile: base della
-- manutenzione); il costo dell'attuale proprietario (`owner_cost_eur`, NULL = capex) è la base dell'ammortamento, sulla
-- vita residua (`life_annate`, NULL = vita del registro), come per i mezzi ceduti all'asta.
ALTER TABLE agri_irrigation
  ADD COLUMN owner_cost_eur numeric(18,2) CHECK (owner_cost_eur IS NULL OR owner_cost_eur >= 0),
  ADD COLUMN life_annate integer CHECK (life_annate IS NULL OR life_annate >= 1),
  ADD COLUMN transfers integer NOT NULL DEFAULT 0 CHECK (transfers >= 0);

-- Guardia: dati d'installazione immutabili. Unica eccezione il subentro nel terreno, che cambia proprietario, costo del
-- proprietario, ammortamento cumulato (azzerato) e vita residua, e solo incrementando `transfers` di uno.
CREATE OR REPLACE FUNCTION agri_irrigation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE handover boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agri_irrigation: gli impianti non si cancellano'; END IF;
  handover := OLD.status = 'installed' AND NEW.transfers = OLD.transfers + 1 AND NEW.company_id <> OLD.company_id;
  IF NEW.transfers <> OLD.transfers AND NOT handover THEN RAISE EXCEPTION 'agri_irrigation: subentro non valido'; END IF;
  IF NEW.plot_id <> OLD.plot_id OR NEW.capex_eur <> OLD.capex_eur OR NEW.ha <> OLD.ha
     OR (NOT handover AND (NEW.company_id <> OLD.company_id OR NEW.owner_cost_eur IS DISTINCT FROM OLD.owner_cost_eur OR NEW.life_annate IS DISTINCT FROM OLD.life_annate))
     OR NEW.duration_real_h <> OLD.duration_real_h OR NEW.started_at <> OLD.started_at OR NEW.ready_at <> OLD.ready_at
     OR NEW.balance_version_id <> OLD.balance_version_id OR NEW.idempotency_key <> OLD.idempotency_key THEN
    RAISE EXCEPTION 'agri_irrigation: dati dell''installazione immutabili';
  END IF;
  IF OLD.status = 'installed' AND (NEW.status <> OLD.status OR NEW.installed_at IS DISTINCT FROM OLD.installed_at
     OR NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id OR NEW.event_id IS DISTINCT FROM OLD.event_id) THEN
    RAISE EXCEPTION 'agri_irrigation: impianto già installato';
  END IF;
  IF (NOT handover AND NEW.depreciated_eur < OLD.depreciated_eur) OR NEW.depreciated_eur > coalesce(NEW.owner_cost_eur, NEW.capex_eur) THEN
    RAISE EXCEPTION 'agri_irrigation: ammortamento non valido';
  END IF;
  RETURN NEW;
END; $$;

-- Raccolto dell'annata chiuso dalla cessione: nessun secondo raccolto sullo stesso appezzamento nella stessa annata.
ALTER TABLE agri_plot_seasons ADD COLUMN harvest_closed boolean NOT NULL DEFAULT false;

-- Registro dei subentri: storico immutabile (età, stato e annata al trasferimento).
CREATE TABLE agri_plot_transfers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL REFERENCES worlds(id),
  plot_id            uuid NOT NULL REFERENCES agri_plots(id),
  auction_id         uuid NOT NULL UNIQUE REFERENCES mkt_auctions(id),
  seller_company_id  uuid NOT NULL REFERENCES companies(id),
  buyer_company_id   uuid NOT NULL REFERENCES companies(id),
  season_no          integer NOT NULL CHECK (season_no >= 1),
  basis              text NOT NULL CHECK (basis IN ('before_season_work','harvest_closed')),
  state_snapshot     jsonb NOT NULL,
  price_eur          numeric(14,2) NOT NULL CHECK (price_eur > 0),
  fee_eur            numeric(14,2) NOT NULL CHECK (fee_eur >= 0),
  transferred_at     timestamptz NOT NULL,
  CHECK (seller_company_id <> buyer_company_id)
);
CREATE INDEX agri_plot_transfers_plot ON agri_plot_transfers(plot_id, transferred_at);
CREATE TRIGGER agri_plot_transfers_engine BEFORE INSERT ON agri_plot_transfers FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
