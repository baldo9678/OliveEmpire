-- v3.5.3 consolidato §1 — mondo permanente.
-- Riserva fisica di superficie per regione: NPC e giocatori condividono la stessa superficie; un acquisto trasferisce
-- proprietà (player_ha), le reti personali di agricoltori occupano network_ha. Nessuna superficie viene creata.
CREATE TABLE region_land (
  world_id    uuid NOT NULL REFERENCES worlds(id),
  region_id   uuid NOT NULL REFERENCES regions(id),
  region_code text NOT NULL,
  total_ha    numeric(14,2) NOT NULL CHECK (total_ha >= 0),
  player_ha   numeric(14,2) NOT NULL DEFAULT 0 CHECK (player_ha >= 0),
  network_ha  numeric(14,2) NOT NULL DEFAULT 0 CHECK (network_ha >= 0),
  PRIMARY KEY (world_id, region_code),
  CHECK (player_ha + network_ha <= total_ha OR total_ha = 0)
);

-- Reti personali esclusive (§1): ogni agricoltore NPC appartiene al più a una rete. Gli agricoltori senza proprietario
-- (rete regionale condivisa della v3.5.1) restano solo per le convocazioni già in corso.
ALTER TABLE farmer_npcs ADD COLUMN IF NOT EXISTS owner_company_id uuid REFERENCES companies(id);
CREATE INDEX IF NOT EXISTS farmer_npcs_owner ON farmer_npcs(owner_company_id);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS farmer_network_seeded boolean NOT NULL DEFAULT false;

-- Migrazione senza reset: un agricoltore già nella rosa di più aziende va alla prima che l'ha inserito; le altre aziende
-- perdono il rapporto (le convocazioni già fatte restano valide e si consegnano) e ricevono nominativi propri.
UPDATE farmer_npcs f SET owner_company_id = s.company_id
  FROM (SELECT DISTINCT ON (farmer_id) farmer_id, company_id FROM supplier_relationships ORDER BY farmer_id, created_at, company_id) s
 WHERE f.id = s.farmer_id AND f.owner_company_id IS NULL;
DELETE FROM supplier_relationships r USING farmer_npcs f WHERE f.id = r.farmer_id AND f.owner_company_id <> r.company_id;

-- §1.1 — stato del mercato strutturale per segmento (cultivar × settore) e annata: osservatorio e controller NPC.
CREATE TABLE market_segments (
  world_id         uuid NOT NULL REFERENCES worlds(id),
  season_no        integer NOT NULL,
  cultivar_code    text NOT NULL,
  need_t           numeric(16,3) NOT NULL,
  player_supply_t  numeric(16,3) NOT NULL,
  player_next_t    numeric(16,3) NOT NULL,
  npc_target_t     numeric(16,3) NOT NULL,
  npc_supply_t     numeric(16,3) NOT NULL,
  npc_capacity_t   numeric(16,3) NOT NULL,
  price_factor     numeric(10,6) NOT NULL,
  config_version   text NOT NULL,
  computed_at      timestamptz NOT NULL,
  PRIMARY KEY (world_id, season_no, cultivar_code)
);
