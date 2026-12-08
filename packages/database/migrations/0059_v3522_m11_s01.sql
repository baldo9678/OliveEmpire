-- M11-S01 (Balance 3.5.22.13): voto segreto della votazione straordinaria, piano di rientro da saturazione del fido.
-- Nessun dato di gioco reinizializzato; le righe esistenti (solo database isolati di prova) sono convertite.

-- ------------------------------------------------------------------------------------------------ voto segreto (DEC-203)
-- Il registro dei votanti garantisce l'unicità del voto (un voto per azienda e votazione, non modificabile); il
-- conteggio per candidato è separato e non conserva alcun legame elettore → candidato.
CREATE TABLE cons_ballot_tally (
  election_id          uuid NOT NULL REFERENCES cons_elections(id),
  candidate_company_id uuid NOT NULL REFERENCES companies(id),
  votes                integer NOT NULL DEFAULT 0 CHECK (votes >= 0),
  PRIMARY KEY (election_id, candidate_company_id),
  FOREIGN KEY (election_id, candidate_company_id) REFERENCES cons_candidates(election_id, company_id)
);
INSERT INTO cons_ballot_tally(election_id, candidate_company_id, votes)
  SELECT election_id, candidate_company_id, count(*)::int FROM cons_ballots GROUP BY election_id, candidate_company_id;
ALTER TABLE cons_ballots DROP CONSTRAINT cons_ballots_election_id_candidate_company_id_fkey;
ALTER TABLE cons_ballots DROP CONSTRAINT cons_ballots_candidate_company_id_fkey;
ALTER TABLE cons_ballots DROP COLUMN candidate_company_id;
-- Gli istanti di voto restano a minuto: con il conteggio separato non permettono di ricostruire la scelta.
UPDATE cons_ballots SET at = date_trunc('minute', at);

-- ------------------------------------------------------------------------------------------------ piano da saturazione del fido
ALTER TABLE fin_revolving ADD COLUMN saturation_plan_since timestamptz;
ALTER TABLE fin_revolving ADD COLUMN saturation_plan_loan_id uuid REFERENCES fin_loans(id);
ALTER TABLE fin_revolving_moves DROP CONSTRAINT fin_revolving_moves_kind_check;
ALTER TABLE fin_revolving_moves ADD CONSTRAINT fin_revolving_moves_kind_check CHECK (kind IN ('draw','repay','interest','interest_paid','plan_conversion'));
-- Una sola conversione per fido.
CREATE UNIQUE INDEX fin_revolving_moves_one_conversion ON fin_revolving_moves(revolving_id) WHERE kind = 'plan_conversion';
