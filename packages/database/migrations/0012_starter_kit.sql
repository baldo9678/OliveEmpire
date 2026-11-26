-- Decisione del proprietario (26/11/2026): dotazione iniziale (uliveto + magazzino) per i nuovi giocatori.
-- Per mondo, così i mondi di prova storici possono restare «solo capitale».
ALTER TABLE worlds ADD COLUMN IF NOT EXISTS starter_kit boolean NOT NULL DEFAULT true;
