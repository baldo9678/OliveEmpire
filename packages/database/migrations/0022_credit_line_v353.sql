-- v3.5.3 §5 — fido accordato come linea di credito rivista per annata (tetto aggregato per rating, formula di prodotto).
-- Additiva: le aziende esistenti senza revisione usano il calcolo al volo finché la prima revisione non lo fissa.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fido_limit numeric(14,2);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fido_rate numeric(8,5);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fido_rating text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fido_reviewed_season int;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fido_components jsonb;
