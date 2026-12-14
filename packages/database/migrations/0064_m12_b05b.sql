-- M12-B05-B — Deliberazioni approvate dal proprietario. Additiva e compatibile: nessuna riga esistente cancellata.
-- 1) Mercato NPC alpha: bacino unico del fresco (DEC-254), domanda non alimentare del lampante (DEC-247-NF),
--    offerta NPC di sfuso (DEC-256). Solo tabelle alpha_*: nessun effetto sui mondi non registrati.
ALTER TABLE alpha_npc_demand_pools DROP CONSTRAINT IF EXISTS alpha_npc_demand_pools_product_check;
ALTER TABLE alpha_npc_demand_pools ADD CONSTRAINT alpha_npc_demand_pools_product_check CHECK (product IN ('fresh_oil','fresh_table','bulk_oil','table_semi','fresh_all','lampante_nf'));
ALTER TABLE alpha_npc_offer_pools DROP CONSTRAINT IF EXISTS alpha_npc_offer_pools_product_check;
ALTER TABLE alpha_npc_offer_pools ADD CONSTRAINT alpha_npc_offer_pools_product_check CHECK (product IN ('fresh_oil','fresh_table','bulk_oil'));
COMMENT ON COLUMN alpha_npc_offer_pools.o0_kg IS 'Riserva iniziale: kg per il fresco, L per lo sfuso (DEC-256; il tetto distrettuale è consumato in kg equivalenti)';

-- 2) DEC-248-NRV: costo storico originario conservato separatamente dal valore contabile corrente (NULL = mai svalutato).
ALTER TABLE inventory_lots ADD COLUMN IF NOT EXISTS cost_original numeric(20,4);
CREATE TABLE IF NOT EXISTS inv_nrv_adjustments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL REFERENCES companies(id),
  lot_id      uuid NOT NULL REFERENCES inventory_lots(id),
  season_no   integer NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('writedown','writeback')),
  book_before numeric(20,4) NOT NULL,
  nrv_eur     numeric(20,4) NOT NULL,
  amount_eur  numeric(20,2) NOT NULL CHECK (amount_eur > 0),
  basis       jsonb NOT NULL,
  at          timestamptz NOT NULL,
  UNIQUE (lot_id, season_no)
);
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT a.world_id, a.company_id, '5810', 'expense', 'Svalutazione scorte (valore netto di realizzo)' FROM accounts a WHERE a.code = '5450'
ON CONFLICT (company_id, code) DO NOTHING;

-- 3) DEC-258: privati acquisiti dall'azienda con campagne Social/Search (coorti del bacino condiviso) e saturazione
--    persistente per azienda, distretto e tipo (ripetere la campagna non azzera la quota raggiunta).
CREATE TABLE IF NOT EXISTS com_private_reach (
  company_id   uuid NOT NULL REFERENCES companies(id),
  district_id  text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('social','search')),
  season_no    integer NOT NULL,
  reach        numeric(10,8) NOT NULL CHECK (reach BETWEEN 0 AND 1),
  PRIMARY KEY (company_id, district_id, kind, season_no)
);
CREATE TABLE IF NOT EXISTS com_private_customers (
  company_id   uuid NOT NULL REFERENCES companies(id),
  customer_id  uuid NOT NULL REFERENCES com_customers(id),
  season_no    integer NOT NULL,
  persons      numeric(14,4) NOT NULL CHECK (persons >= 0),
  PRIMARY KEY (company_id, customer_id, season_no)
);
CREATE TABLE IF NOT EXISTS com_private_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL,
  company_id      uuid NOT NULL REFERENCES companies(id),
  district_id     text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('social','search')),
  budget_eur      numeric(14,2) NOT NULL,
  spend_eur       numeric(14,2) NOT NULL,
  reach_from      numeric(10,8) NOT NULL,
  reach_to        numeric(10,8) NOT NULL,
  clicks          integer NOT NULL,
  persons         numeric(14,4) NOT NULL,
  season_no       integer NOT NULL,
  idempotency_key text NOT NULL,
  at              timestamptz NOT NULL,
  UNIQUE (company_id, idempotency_key)
);
