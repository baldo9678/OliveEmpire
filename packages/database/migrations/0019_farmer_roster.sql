-- v3.5.1 §6.2 — rosa personale di agricoltori con rinnovo annuo esplicito; §6.2 classificazione del
-- sottocrivello a carico del primo stabilimento che classifica (costo registrato sulla convocazione).
CREATE TABLE supplier_relationships (
  company_id      uuid NOT NULL REFERENCES companies(id),
  farmer_id       uuid NOT NULL REFERENCES farmer_npcs(id),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  since_season    integer NOT NULL,
  renewed_season  integer NOT NULL,
  origin          text NOT NULL CHECK (origin IN ('initial','network')),
  created_at      timestamptz NOT NULL,
  PRIMARY KEY (company_id, farmer_id)
);
CREATE INDEX supplier_relationships_farmer ON supplier_relationships(farmer_id);
-- Segna che la rosa iniziale è già stata assegnata (anche se poi il giocatore la svuota).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS farmer_roster_seeded boolean NOT NULL DEFAULT false;
ALTER TABLE conferment_bookings ADD COLUMN IF NOT EXISTS classification_kg numeric(14,3) NOT NULL DEFAULT 0;
ALTER TABLE conferment_bookings ADD COLUMN IF NOT EXISTS classification_cost numeric(14,2) NOT NULL DEFAULT 0;
