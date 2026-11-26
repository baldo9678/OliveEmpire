-- Olive Empire — Migrazione 0003: acqua per fabbisogno e acquisti a stagione avanzata
-- Decisione del proprietario (25/11/2026):
--  * ogni ettaro ha un fabbisogno idrico stagionale; pioggia e irrigazione si sommano mm per mm;
--  * l'uliveto comprato a stagione avanzata fruttifica nell'annata e paga le lavorazioni già eseguite.

-- Il secchio di umidità del suolo è sostituito dal bilancio stagionale (mm cumulati nella finestra).
ALTER TABLE crop_states DROP COLUMN soil_moisture_mm;
ALTER TABLE crop_states DROP COLUMN water_integral;
ALTER TABLE crop_states ADD COLUMN rain_mm numeric(12,4) NOT NULL DEFAULT 0 CHECK (rain_mm >= 0);
ALTER TABLE crop_states ADD COLUMN irrigation_mm numeric(12,4) NOT NULL DEFAULT 0 CHECK (irrigation_mm >= 0);

-- Lavorazioni standard pagate all'acquisto (tracciabilità del prezzo).
ALTER TABLE orchards ADD COLUMN care_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (care_cost >= 0);
ALTER TABLE orchards ADD COLUMN care_ops jsonb NOT NULL DEFAULT '[]'::jsonb;
