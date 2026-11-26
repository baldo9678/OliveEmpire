-- Milestone 5 parte 2: mezzi agricoli propri (catalogo v3.0 «Farm Asset»).
-- Sono cespiti dell'azienda come le macchine (usura, manutenzione, guasti, ammortamento), ma non stanno
-- in uno stabilimento: appartengono a una regione e lavorano sugli uliveti della stessa regione.
ALTER TABLE company_assets ALTER COLUMN facility_id DROP NOT NULL;
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'machine' CHECK (kind IN ('machine','farm'));
ALTER TABLE company_assets ADD COLUMN IF NOT EXISTS region_id uuid REFERENCES regions(id);
ALTER TABLE company_assets ADD CONSTRAINT company_assets_location_chk
  CHECK ((kind = 'machine' AND facility_id IS NOT NULL) OR (kind = 'farm' AND facility_id IS NULL AND region_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS company_assets_farm_idx ON company_assets(company_id, region_id) WHERE kind = 'farm' AND status = 'installed';
