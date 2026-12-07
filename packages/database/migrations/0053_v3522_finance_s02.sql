-- Olive Empire — Migrazione 0053: M08-S02 (Master §13).
-- 1) Competenza delle commissioni di canale (correzione DEC-124 richiesta dal proprietario): costo 5450 alla fatturazione,
--    contropartita 2300 «Commissioni di canale da regolare» (codice legacy «Servizi maturati da pagare», stessa natura);
--    l'incasso chiude 1100 al lordo con 1000 netto + 2300, senza secondo costo.
-- 2) Finanziamenti (mutuo, strumentale): impegni bancari, erogazione diretta al fornitore al completamento, piano
--    francese per annata, rate, rimborso anticipato; oneri finanziari su 5750 (nuovo: il codice legacy 5700 è R&D in 3.5.22).
--    L'erogazione resta bloccata finché rating dinamico, collateral prudenziale e DSCR non sono approvati.
-- 3) Imposte d'annata (finance.tax_rate, tax_loss_carry_annate, tax_payment_h): regime fiscale per mondo dall'annata
--    in corso all'attivazione (nessuna annata già chiusa viene riscritta).
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, x.code, x.type::account_type, x.name
  FROM companies c JOIN worlds w ON w.id = c.world_id
 CROSS JOIN (VALUES ('2300', 'liability', 'Commissioni di canale da regolare'), ('5750', 'expense', 'Oneri finanziari')) AS x(code, type, name)
 WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;

-- Crediti emessi prima della competenza: commissione fissata ma non ancora rilevata (registrata all'incasso, regime S01).
ALTER TABLE com_receivables ADD COLUMN commission_accrued_at timestamptz;

-- ------------------------------------------------------------------------------------------------ finanziamenti
CREATE TABLE fin_loan_commitments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL,
  product         text NOT NULL CHECK (product IN ('realestate','equipment')),
  purpose         text NOT NULL,
  asset_account   text NOT NULL CHECK (asset_account IN ('1500','1510','1520','1530')),
  source_type     text NOT NULL,              -- acquisto finanziato (pagamento diretto al fornitore al completamento)
  source_ref      text NOT NULL,
  asset_price_eur numeric(18,2) NOT NULL CHECK (asset_price_eur > 0),
  principal_eur   numeric(18,2) NOT NULL CHECK (principal_eur > 0),
  own_share_eur   numeric(18,2) NOT NULL CHECK (own_share_eur >= 0),
  rate            numeric(8,6) NOT NULL CHECK (rate >= 0 AND rate < 1),
  annate          integer NOT NULL CHECK (annate >= 1),
  rating          text NOT NULL,
  approval        jsonb NOT NULL,             -- verifiche superate all'approvazione (LTV, durata, cap, DSCR, collateral)
  status          text NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','disbursed','cancelled')),
  approved_at     timestamptz NOT NULL,
  disbursed_at    timestamptz,
  CHECK (asset_price_eur = principal_eur + own_share_eur),
  UNIQUE (company_id, source_type, source_ref),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);

CREATE TABLE fin_loans (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id               uuid NOT NULL,
  company_id             uuid NOT NULL,
  commitment_id          uuid NOT NULL UNIQUE REFERENCES fin_loan_commitments(id),
  product                text NOT NULL,
  purpose                text NOT NULL,
  principal_eur          numeric(18,2) NOT NULL CHECK (principal_eur > 0),
  rate                   numeric(8,6) NOT NULL,            -- tasso fisso contrattuale
  annate                 integer NOT NULL,
  installment_eur        numeric(18,2) NOT NULL,           -- rata francese per annata
  outstanding_eur        numeric(18,2) NOT NULL CHECK (outstanding_eur >= 0),
  disbursed_at           timestamptz NOT NULL,
  status                 text NOT NULL DEFAULT 'active' CHECK (status IN ('active','repaid','early_repaid')),
  closed_at              timestamptz,
  CHECK ((status = 'active') = (closed_at IS NULL)),
  CHECK (status = 'active' OR outstanding_eur = 0),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);

CREATE TABLE fin_loan_installments (
  loan_id       uuid NOT NULL REFERENCES fin_loans(id),
  n             integer NOT NULL CHECK (n >= 1),
  due_at        timestamptz NOT NULL,
  principal_eur numeric(18,2) NOT NULL CHECK (principal_eur >= 0),
  interest_eur  numeric(18,2) NOT NULL CHECK (interest_eur >= 0),
  status        text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','paid','overdue','cancelled')),
  paid_at       timestamptz,
  PRIMARY KEY (loan_id, n),
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
);
CREATE INDEX fin_loan_installments_due_idx ON fin_loan_installments(due_at) WHERE status IN ('scheduled','overdue');

-- ------------------------------------------------------------------------------------------------ imposte
CREATE TABLE fin_tax_regime (
  world_id      uuid PRIMARY KEY REFERENCES worlds(id),
  first_season  integer NOT NULL CHECK (first_season >= 1),   -- prima annata tassata (nessuna riscrittura del passato)
  activated_at  timestamptz NOT NULL DEFAULT now()
);
-- Mondi esistenti: tassata dall'annata in corso (la prima non ancora chiusa).
INSERT INTO fin_tax_regime(world_id, first_season)
SELECT w.id, coalesce((SELECT max(season_no) FROM seasons s WHERE s.world_id = w.id AND s.status = 'closed'), 0) + 1
  FROM worlds w WHERE w.engine_version = '3.5.22'
ON CONFLICT DO NOTHING;

CREATE TABLE fin_tax_assessments (
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL,
  season_no       integer NOT NULL,
  pre_tax_eur     numeric(18,2) NOT NULL,                 -- risultato ante imposte dell'annata
  losses_used_eur numeric(18,2) NOT NULL CHECK (losses_used_eur >= 0),
  taxable_eur     numeric(18,2) NOT NULL CHECK (taxable_eur >= 0),
  tax_eur         numeric(18,2) NOT NULL CHECK (tax_eur >= 0),
  loss_eur        numeric(18,2) NOT NULL CHECK (loss_eur >= 0),   -- perdita fiscale generata (riportabile)
  loss_used_eur   numeric(18,2) NOT NULL DEFAULT 0 CHECK (loss_used_eur >= 0 AND loss_used_eur <= loss_eur),
  assessed_at     timestamptz NOT NULL,
  due_at          timestamptz,
  status          text NOT NULL CHECK (status IN ('none','due','paid','overdue','baseline_missing')),
  paid_at         timestamptz,
  PRIMARY KEY (company_id, season_no),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
