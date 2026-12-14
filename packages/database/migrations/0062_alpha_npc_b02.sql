-- M12-B02 — Mercato NPC sperimentale dell'alpha: semilavorati da mensa (DEC-244, indirizzo approvato, parametri
-- quantitativi in attesa di approvazione definitiva) e base della domanda tracciata (DEC-246 B). Solo tabelle alpha_*:
-- nessun effetto sui mondi non registrati in alpha_market_worlds. Additiva: righe esistenti invariate.
ALTER TABLE alpha_npc_demand_pools DROP CONSTRAINT IF EXISTS alpha_npc_demand_pools_product_check;
ALTER TABLE alpha_npc_demand_pools ADD CONSTRAINT alpha_npc_demand_pools_product_check CHECK (product IN ('fresh_oil','fresh_table','bulk_oil','table_semi'));
ALTER TABLE alpha_npc_demand_pools ADD COLUMN IF NOT EXISTS basis text;
COMMENT ON COLUMN alpha_npc_demand_pools.basis IS 'Base di calcolo di d0: players_potential (m, B01) oppure npc_potential (lambda, DEC-246 B, sperimentale)';
ALTER TABLE alpha_npc_trades ADD COLUMN IF NOT EXISTS detail jsonb;
COMMENT ON COLUMN alpha_npc_trades.detail IS 'Scomposizione del prezzo (ancora, pass-through, qualità, segmento) al momento dello scambio';
