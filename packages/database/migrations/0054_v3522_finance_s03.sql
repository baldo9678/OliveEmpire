-- Olive Empire — Migrazione 0054: M08-S03 sistema bancario (Master §13, Balance 3.5.22.10; approvazioni del proprietario
-- 2026-12-07: P0-21 rating dinamico, DEC-148 patrimonio prudenziale, garanzie bancarie, DEC-149 rinnovo arboreo, DEC-146).
--
-- * Rating d'annata (P0-21): una riga per azienda e annata chiusa, più eventuali aggiornamenti straordinari (insolvenza
--   grave). Immutabile: il rating modifica soltanto i nuovi contratti.
-- * Garanzie: solo il bene finanziato, di proprietà; costituita all'approvazione (riservata), attiva all'erogazione,
--   liberata all'estinzione del finanziamento. Una sola garanzia attiva per bene finanziato (nessuna duplicazione).
-- * Interessi delle rate scadute rilevati per competenza alla scadenza (5750 / 2100), non al pagamento.
-- * Piano di rientro (ristrutturazione): finanziamento di prodotto `restructuring` che sostituisce le rate scadute oltre
--   la grace, tasso `finance.restructure_rate`, durata in `finance.restructure_annate`. Nessuna liquidità nuova.
-- * Stato del credito: timer persistito dell'arretrato oltre la soglia d'insolvenza grave.

ALTER TABLE fin_loans ALTER COLUMN commitment_id DROP NOT NULL;
ALTER TABLE fin_loans ADD COLUMN restructured_from uuid[];          -- finanziamenti di origine delle rate ristrutturate
ALTER TABLE fin_loans ADD CONSTRAINT fin_loans_origin_chk CHECK ((product = 'restructuring') = (commitment_id IS NULL));

ALTER TABLE fin_loan_installments DROP CONSTRAINT fin_loan_installments_status_check;
ALTER TABLE fin_loan_installments ADD CONSTRAINT fin_loan_installments_status_check CHECK (status IN ('scheduled','paid','overdue','cancelled','restructured'));
ALTER TABLE fin_loan_installments ADD COLUMN interest_accrued_at timestamptz;   -- interessi della rata scaduta rilevati per competenza
ALTER TABLE fin_loan_installments ADD COLUMN restructuring_id uuid REFERENCES fin_loans(id);
ALTER TABLE fin_loan_installments ADD CONSTRAINT fin_loan_installments_restr_chk CHECK ((status = 'restructured') = (restructuring_id IS NOT NULL));

CREATE TABLE fin_ratings (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id            uuid NOT NULL,
  company_id          uuid NOT NULL,
  season_no           integer,                                   -- annata chiusa che ha generato l'aggiornamento
  kind                text NOT NULL CHECK (kind IN ('annual','extraordinary')),
  score               numeric(8,2) NOT NULL,
  raw_class           text NOT NULL,
  class               text NOT NULL,
  previous_class      text,
  reason              text NOT NULL,
  punctuality         numeric(8,4) NOT NULL,
  service_capacity    numeric(8,4) NOT NULL,
  equity_score        numeric(8,4) NOT NULL,
  dscr                numeric(12,4),
  details             jsonb NOT NULL,
  computed_at         timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX fin_ratings_annual_uq ON fin_ratings(company_id, season_no) WHERE kind = 'annual';
CREATE INDEX fin_ratings_company_idx ON fin_ratings(company_id, computed_at DESC);
CREATE TRIGGER fin_ratings_immutable BEFORE UPDATE OR DELETE ON fin_ratings FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE fin_collateral (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  commitment_id    uuid NOT NULL UNIQUE REFERENCES fin_loan_commitments(id),
  loan_id          uuid REFERENCES fin_loans(id),
  kind             text NOT NULL CHECK (kind IN ('land_plot','site','site_expansion','ind_asset','asset_upgrade','grove_renewal')),
  asset_ref        text NOT NULL,                               -- bene gravato (terreno, sede, macchina…)
  component_ref    text NOT NULL,                               -- componente finanziata (acquisto, ampliamento, upgrade, rinnovo)
  value_eur        numeric(18,2) NOT NULL CHECK (value_eur > 0), -- min(prezzo, valore contabile applicabile)
  ltv              numeric(6,4) NOT NULL CHECK (ltv > 0 AND ltv <= 1),
  financeable_eur  numeric(18,2) NOT NULL CHECK (financeable_eur >= 0),
  status           text NOT NULL CHECK (status IN ('reserved','active','released')),
  created_at       timestamptz NOT NULL,
  released_at      timestamptz,
  CHECK ((status = 'released') = (released_at IS NOT NULL)),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE INDEX fin_collateral_asset_idx ON fin_collateral(asset_ref) WHERE status <> 'released';
CREATE UNIQUE INDEX fin_collateral_component_uq ON fin_collateral(kind, component_ref) WHERE status <> 'released';   -- nessuna duplicazione

CREATE TABLE fin_credit_status (
  company_id          uuid PRIMARY KEY REFERENCES companies(id),
  world_id            uuid NOT NULL REFERENCES worlds(id),
  over_threshold_since timestamptz,                             -- arretrato oltre la soglia d'insolvenza grave dal…
  severe_since        timestamptz,                              -- insolvenza grave accertata (durata superata)
  updated_at          timestamptz NOT NULL
);
