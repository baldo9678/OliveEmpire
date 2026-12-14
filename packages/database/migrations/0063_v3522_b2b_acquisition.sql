-- M12-B04 — Acquisizione B2B (Master §10, normata) e occasioni d'ordine sperimentali DEC-253 (solo mondi alpha che le
-- abilitano). Additiva: nessuna riga esistente modificata, nessun salvataggio cancellato.

-- Conto dei costi di marketing e acquisizione clienti (spesa reale delle campagne), per le aziende 3.5.22 esistenti.
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT a.world_id, a.company_id, '5400', 'expense', 'Marketing e acquisizione clienti' FROM accounts a WHERE a.code = '5450'
ON CONFLICT (company_id, code) DO NOTHING;

-- Campagne di acquisizione autorizzate (spesa effettiva = lead generati × CPL; idempotenti per chiave).
CREATE TABLE com_lead_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('lead_b2b')),
  district_id     text NOT NULL,
  customer_types  text[] NOT NULL,
  budget_eur      numeric(14,2) NOT NULL CHECK (budget_eur > 0),
  cpl_eur         numeric(10,2) NOT NULL CHECK (cpl_eur > 0),
  leads           integer NOT NULL CHECK (leads > 0),
  spend_eur       numeric(14,2) NOT NULL CHECK (spend_eur > 0),
  conversion      numeric(8,6) NOT NULL CHECK (conversion BETWEEN 0 AND 1),
  clients         integer NOT NULL CHECK (clients >= 0),
  season_no       integer NOT NULL CHECK (season_no >= 1),
  balance_version text NOT NULL,
  idempotency_key text NOT NULL,
  authorized_at   timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, idempotency_key)
);
CREATE TRIGGER com_lead_campaigns_engine BEFORE INSERT ON com_lead_campaigns FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES com_lead_campaigns(id);
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS lead_expires_season_no integer;
ALTER TABLE com_crm_entries ADD COLUMN IF NOT EXISTS conversion_draw numeric(18,16);
COMMENT ON COLUMN com_crm_entries.conversion_draw IS 'Estrazione unica della conversione del lead (seed del mondo), mai ripetuta';

-- Occasioni d'ordine DEC-253 (sperimentale): una estrazione per (azienda, cliente, finestra), con esito tracciato.
CREATE TABLE com_b2b_order_draws (
  company_id     uuid NOT NULL REFERENCES companies(id),
  customer_id    uuid NOT NULL REFERENCES com_customers(id),
  window_at      timestamptz NOT NULL,
  reference_key  text,
  units          integer NOT NULL DEFAULT 0 CHECK (units >= 0),
  unit_price_eur numeric(14,4),
  wtp_median_eur numeric(14,4),
  probability    numeric(8,6),
  draw           numeric(18,16),
  outcome        text NOT NULL CHECK (outcome IN ('order','declined_price','no_need','no_catalog','no_reference')),
  order_id       uuid REFERENCES com_b2b_orders(id),
  PRIMARY KEY (company_id, customer_id, window_at)
);
