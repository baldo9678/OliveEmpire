-- Olive Empire — Migrazione 0006: finanza (Milestone 5)
-- Chiusura contabile d'annata, imposte con riporto perdite, ammortamenti per cespite,
-- prestiti con piano di ammortamento e rating, stati di crisi. Manuale v1.2 §16, §17.

-- Quote di ammortamento per cespite e annata (idempotenti): il fondo 1590 è la loro somma.
CREATE TABLE depreciation_entries (
  company_id  uuid NOT NULL REFERENCES companies(id),
  season_no   integer NOT NULL,
  asset_kind  text NOT NULL CHECK (asset_kind IN ('building','machine','orchard','irrigation')),
  asset_ref   uuid NOT NULL,
  account     text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (company_id, season_no, asset_kind, asset_ref)
);

-- Perdite fiscali riportabili (5 annate, FIFO).
CREATE TABLE tax_loss_carryforwards (
  company_id     uuid NOT NULL REFERENCES companies(id),
  origin_season  integer NOT NULL,
  amount         numeric(18,2) NOT NULL CHECK (amount > 0),
  remaining      numeric(18,2) NOT NULL CHECK (remaining >= 0 AND remaining <= amount),
  expiry_season  integer NOT NULL,
  PRIMARY KEY (company_id, origin_season)
);

-- Report d'annata immutabili (§17).
CREATE TABLE season_closings (
  company_id   uuid NOT NULL REFERENCES companies(id),
  world_id     uuid NOT NULL REFERENCES worlds(id),
  season_no    integer NOT NULL,
  revenue      numeric(18,2) NOT NULL,
  expenses     numeric(18,2) NOT NULL,
  ebitda       numeric(18,2) NOT NULL,
  depreciation numeric(18,2) NOT NULL,
  pretax       numeric(18,2) NOT NULL,
  loss_used    numeric(18,2) NOT NULL,
  taxable      numeric(18,2) NOT NULL,
  tax_rate     numeric(8,6) NOT NULL,
  tax          numeric(18,2) NOT NULL,
  net_income   numeric(18,2) NOT NULL,
  statements   jsonb NOT NULL,
  closed_at    timestamptz NOT NULL,
  PRIMARY KEY (company_id, season_no)
);
CREATE TRIGGER season_closings_immutable BEFORE UPDATE OR DELETE ON season_closings FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Prestiti (§17): annualità alla francese su annate di gioco, tasso = base + spread del rating.
CREATE TYPE loan_status AS ENUM ('active','repaid','restructured');
CREATE TABLE loans (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL,
  company_id       uuid NOT NULL,
  product          text NOT NULL,
  principal        numeric(18,2) NOT NULL CHECK (principal > 0),
  outstanding      numeric(18,2) NOT NULL CHECK (outstanding >= 0),
  rate_type        text NOT NULL CHECK (rate_type IN ('fixed','variable')),
  base_rate        numeric(10,6) NOT NULL,
  spread           numeric(10,6) NOT NULL,
  rating           text NOT NULL,
  term_seasons     integer NOT NULL CHECK (term_seasons > 0),
  installments_left integer NOT NULL CHECK (installments_left >= 0),
  status           loan_status NOT NULL DEFAULT 'active',
  issued_at        timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE INDEX loans_company_idx ON loans(company_id, status);

CREATE TYPE installment_status AS ENUM ('scheduled','paid','missed');
CREATE TABLE loan_installments (
  loan_id        uuid NOT NULL REFERENCES loans(id),
  n              integer NOT NULL CHECK (n >= 1),
  due_at         timestamptz NOT NULL,
  principal_due  numeric(18,2) NOT NULL CHECK (principal_due >= 0),
  interest_due   numeric(18,2) NOT NULL CHECK (interest_due >= 0),
  rate           numeric(10,6) NOT NULL,
  status         installment_status NOT NULL DEFAULT 'scheduled',
  paid_at        timestamptz,
  PRIMARY KEY (loan_id, n)
);

-- Ultimo rating calcolato (storico per audit).
CREATE TABLE credit_ratings (
  id          bigserial PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES companies(id),
  computed_at timestamptz NOT NULL,
  score       numeric(6,2) NOT NULL,
  class       text NOT NULL,
  provisional boolean NOT NULL,
  components  jsonb NOT NULL
);
CREATE INDEX credit_ratings_company_idx ON credit_ratings(company_id, computed_at DESC);

-- Imposte dovute (pagamento entro 24 h dall'apertura della nuova annata).
CREATE TABLE tax_payments (
  company_id uuid NOT NULL REFERENCES companies(id),
  season_no  integer NOT NULL,
  amount     numeric(18,2) NOT NULL CHECK (amount > 0),
  paid       numeric(18,2) NOT NULL DEFAULT 0 CHECK (paid >= 0),
  due_at     timestamptz NOT NULL,
  PRIMARY KEY (company_id, season_no)
);

ALTER TABLE loans ADD COLUMN suspended_until timestamptz;
