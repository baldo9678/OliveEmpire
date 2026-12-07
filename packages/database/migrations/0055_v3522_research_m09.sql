-- Olive Empire — Migrazione 0055: M09-S01 ricerca e sviluppo (Master §15, Balance 3.5.22.10 `research`).
--
-- * Livello raggiunto per azienda e area (sette aree, dieci livelli sequenziali): una riga per area completata almeno
--   una volta; il livello cresce solo al completamento di un progetto (nessun beneficio anticipato).
-- * Progetti: uno attivo o in pausa per (azienda, area); rate per annata di ricerca pagate a inizio step (5700),
--   pausa senza pagamento con avanzamento conservato, completamento quando tutte le rate sono pagate e il tempo è
--   trascorso. Riduzione CEO della durata fissata all'avvio (oggi 0: assunzioni non attive).
-- * Centri di ricerca propri: livello, slot, livello massimo. La costruzione non ha percorso applicativo finché manca
--   `research.center_area_m2` (P0-10); la tabella esiste per gli slot e per l'opex d'annata.

CREATE TABLE rd_centers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  site_id       uuid NOT NULL REFERENCES ind_sites(id),
  level         integer NOT NULL CHECK (level BETWEEN 1 AND 5),
  status        text NOT NULL CHECK (status IN ('active','inactive')),
  built_at      timestamptz NOT NULL,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX rd_centers_one_active ON rd_centers(company_id) WHERE status = 'active';   -- un centro attivo per azienda

CREATE TABLE rd_levels (
  company_id    uuid NOT NULL REFERENCES companies(id),
  area          text NOT NULL CHECK (area IN ('AG','BI','IN','PR','LG','CM','EN')),
  level         integer NOT NULL CHECK (level BETWEEN 1 AND 10),
  completed_at  timestamptz NOT NULL,
  project_id    uuid NOT NULL,
  PRIMARY KEY (company_id, area)
);

CREATE TABLE rd_projects (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL,
  company_id         uuid NOT NULL,
  area               text NOT NULL CHECK (area IN ('AG','BI','IN','PR','LG','CM','EN')),
  level              integer NOT NULL CHECK (level BETWEEN 1 AND 10),
  cost_eur           numeric(18,2) NOT NULL CHECK (cost_eur > 0),
  duration_annate    integer NOT NULL CHECK (duration_annate > 0),
  ceo_reduction      numeric(6,4) NOT NULL DEFAULT 0,
  step_h             numeric(12,4) NOT NULL CHECK (step_h > 0),
  status             text NOT NULL CHECK (status IN ('active','paused','completed')),
  started_at         timestamptz NOT NULL,
  paused_at          timestamptz,
  paused_ms          bigint NOT NULL DEFAULT 0,               -- tempo totale in pausa (l'avanzamento si ferma)
  resume_count       integer NOT NULL DEFAULT 0,
  completes_at       timestamptz,                             -- null mentre è in pausa
  completed_at       timestamptz,
  center_id          uuid REFERENCES rd_centers(id),
  idempotency_key    text NOT NULL,
  CHECK ((status = 'paused') = (paused_at IS NOT NULL)),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  UNIQUE (company_id, idempotency_key),
  UNIQUE (company_id, area, level),                           -- nessun livello ricercato due volte
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id)
);
CREATE UNIQUE INDEX rd_projects_one_per_area ON rd_projects(company_id, area) WHERE status <> 'completed';

CREATE TABLE rd_project_steps (
  project_id   uuid NOT NULL REFERENCES rd_projects(id),
  n            integer NOT NULL CHECK (n >= 1),
  amount_eur   numeric(18,2) NOT NULL CHECK (amount_eur > 0),
  starts_at    timestamptz NOT NULL,
  status       text NOT NULL CHECK (status IN ('scheduled','paid')),
  paid_at      timestamptz,
  CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
  PRIMARY KEY (project_id, n)
);
