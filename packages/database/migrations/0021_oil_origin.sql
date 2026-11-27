-- Decisione del proprietario (27/11/2026): l'olio vale secondo la cultivar d'origine; le commesse d'olio
-- chiedono un'origine (Premium e Luxury solo Nocellara). Commesse storiche: nessuna origine richiesta.
ALTER TABLE npc_purchase_orders ADD COLUMN IF NOT EXISTS oil_origin text;
