-- Olive Empire — Migrazione 0052: M08-S01 chiusura contabile d'annata (Master §13 «a ogni chiusura: attivo = passivo + PN,
-- riconciliare cassa e stock»). Nessuna scrittura di chiusura nel ledger: alla chiusura dell'annata si registra, per
-- azienda, un'istantanea immutabile dei saldi cumulati e dei flussi di cassa cumulati per categoria, calcolati sulle
-- righe visibili. Conto economico, rendiconto e stato patrimoniale d'annata sono differenze tra istantanee consecutive:
-- l'apertura dell'annata successiva coincide per costruzione con la chiusura precedente.
CREATE TABLE fin_season_closings (
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  season_no     integer NOT NULL CHECK (season_no >= 1),
  closed_at     timestamptz NOT NULL,
  balances      jsonb NOT NULL,           -- { codice: saldo naturale } cumulato alla chiusura
  cash_flows    jsonb NOT NULL,           -- { categoria: flusso di cassa cumulato } (metodo diretto)
  checks        jsonb NOT NULL,           -- esiti di quadratura e riconciliazione alla chiusura
  ok            boolean NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, season_no),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE INDEX fin_season_closings_world_idx ON fin_season_closings(world_id, season_no);

CREATE TRIGGER fin_season_closings_immutable BEFORE UPDATE OR DELETE ON fin_season_closings
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
