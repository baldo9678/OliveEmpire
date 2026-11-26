-- Catalogo v3.0 §7: concimi e fitofarmaci a dose variabile.
-- fert_exposure: esposizione cumulata dell'annata per concime (kg/pianta equivalente tradizionale).
-- treatment_residue: punti di qualità persi al raccolto per residui di trattamenti sovradosati.
ALTER TABLE crop_states ADD COLUMN IF NOT EXISTS fert_exposure jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE crop_states ADD COLUMN IF NOT EXISTS treatment_residue numeric(8,4) NOT NULL DEFAULT 0;
