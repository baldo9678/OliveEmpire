-- Olive Empire — Migrazione 0058: M10-S02 (Balance 3.5.22.12).
--
-- * P0-24: scadenza delle commesse dall'aggiudicazione (fresco 12 h, sfuso 48 h, confezionato 72 h reali).
-- * Governo: ultima attività autenticata degli utenti (decadenza dei consiglieri dopo 168 h), anzianità del seggio,
--   votazioni straordinarie (tabelle pronte; apertura non attivabile finché le regole di voto sono pending).
-- * Fondo: donazioni irreversibili dei membri (OE-093) con XP consortili.
-- * Fido: saturazione all'80% con persistenza annuale (blocco aumenti a 2 annate, piano a 4: termini pending).

ALTER TABLE users ADD COLUMN last_active_at timestamptz;

ALTER TABLE cons_members ADD COLUMN board_since timestamptz;
UPDATE cons_members SET board_since = admitted_at WHERE board_seat;
ALTER TABLE cons_members ADD CONSTRAINT cons_members_board_since CHECK (NOT board_seat OR board_since IS NOT NULL);

ALTER TABLE cons_contracts ADD COLUMN awarded_at timestamptz;

ALTER TABLE cons_fund_moves DROP CONSTRAINT IF EXISTS cons_fund_moves_kind_check;
ALTER TABLE cons_fund_moves ADD CONSTRAINT cons_fund_moves_kind_check
  CHECK (kind IN ('entry_fee','annual_fee','donation','guarantee_lock','guarantee_release','guarantee_forfeit','contract_share'));

-- Seggi vacanti e votazioni straordinarie
CREATE TABLE cons_vacancies (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consortium_id     uuid NOT NULL REFERENCES cons_consortia(id),
  vacated_company_id uuid REFERENCES companies(id),
  reason            text NOT NULL CHECK (reason IN ('exit','inactivity')),
  at                timestamptz NOT NULL,
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open','filled')),
  event_id          text NOT NULL UNIQUE
);
CREATE INDEX cons_vacancies_c ON cons_vacancies(consortium_id, status);

CREATE TABLE cons_elections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consortium_id    uuid NOT NULL REFERENCES cons_consortia(id),
  vacancy_id       uuid NOT NULL REFERENCES cons_vacancies(id),
  rules            jsonb NOT NULL,
  electorate       integer NOT NULL CHECK (electorate >= 0),
  opened_at        timestamptz NOT NULL,
  candidacy_until  timestamptz NOT NULL,
  closes_at        timestamptz NOT NULL,
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open','elected','no_candidates','no_quorum','no_majority')),
  winner_company_id uuid REFERENCES companies(id),
  closed_at        timestamptz,
  CHECK (candidacy_until <= closes_at AND closes_at > opened_at)
);
-- Una sola votazione aperta per seggio vacante.
CREATE UNIQUE INDEX cons_elections_open ON cons_elections(vacancy_id) WHERE status = 'open';
CREATE TABLE cons_electorate (
  election_id uuid NOT NULL REFERENCES cons_elections(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  PRIMARY KEY (election_id, company_id)
);
CREATE TABLE cons_candidates (
  election_id uuid NOT NULL REFERENCES cons_elections(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  at          timestamptz NOT NULL,
  PRIMARY KEY (election_id, company_id)
);
-- Unicità del voto: un voto per elettore e votazione, non modificabile.
CREATE TABLE cons_ballots (
  election_id   uuid NOT NULL REFERENCES cons_elections(id),
  voter_company_id uuid NOT NULL REFERENCES companies(id),
  candidate_company_id uuid NOT NULL REFERENCES companies(id),
  at            timestamptz NOT NULL,
  PRIMARY KEY (election_id, voter_company_id),
  FOREIGN KEY (election_id, candidate_company_id) REFERENCES cons_candidates(election_id, company_id)
);

-- Fido: saturazione
ALTER TABLE fin_revolving ADD COLUMN saturation_streak integer NOT NULL DEFAULT 0 CHECK (saturation_streak >= 0);
ALTER TABLE fin_revolving ADD COLUMN saturation_increase_blocked boolean NOT NULL DEFAULT false;
ALTER TABLE fin_revolving ADD COLUMN saturation_plan_required boolean NOT NULL DEFAULT false;
ALTER TABLE fin_revolving ADD COLUMN last_saturation numeric(10,6);
CREATE TABLE fin_revolving_reviews (
  revolving_id uuid NOT NULL REFERENCES fin_revolving(id),
  season_no    integer NOT NULL,
  at           timestamptz NOT NULL,
  granted_eur  numeric(18,2) NOT NULL,
  used_eur     numeric(18,2) NOT NULL,
  saturation   numeric(10,6),
  saturated    boolean NOT NULL,
  streak       integer NOT NULL,
  increase_blocked boolean NOT NULL,
  plan_required boolean NOT NULL,
  granted_after numeric(18,2) NOT NULL,
  PRIMARY KEY (revolving_id, season_no)
);
