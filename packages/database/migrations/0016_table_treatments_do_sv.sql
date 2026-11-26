-- v3.5.1 §8: trattamenti DO (fusti rossi) e SV (silos PRFV) come fasi uniche in contenitore.
-- Additiva: i lavori storici (deamarizzazione, fermentazione) restano leggibili e completabili.
ALTER TABLE container_jobs DROP CONSTRAINT IF EXISTS container_jobs_phase_check;
ALTER TABLE container_jobs ADD CONSTRAINT container_jobs_phase_check
  CHECK (phase IN ('table_load','debittering','fermentation','container_cleaning','treatment_do','treatment_sv'));
