-- v3.5.3 §2 — coda esplicita di molitura (anche Base): lotti già presenti e autorizzati; nessun acquisto né batch futuro implicito.
CREATE TABLE milling_queue (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id      uuid NOT NULL,
  company_id    uuid NOT NULL,
  facility_id   uuid NOT NULL,
  lot_id        uuid NOT NULL,
  position      int NOT NULL,
  priority_mode text NOT NULL DEFAULT 'manual' CHECK (priority_mode IN ('manual','fefo','quality')),
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','started','cancelled','dropped')),
  authorized_by uuid NOT NULL,
  authorized_at timestamptz NOT NULL,
  operation_id  uuid,
  last_reason   text,
  updated_at    timestamptz NOT NULL,
  FOREIGN KEY (facility_id, company_id) REFERENCES facilities(id, company_id)
);
-- Un lotto in coda una sola volta (stock unico, nessuna doppia prenotazione).
CREATE UNIQUE INDEX milling_queue_lot_uq ON milling_queue(lot_id) WHERE status = 'queued';
CREATE INDEX milling_queue_facility_idx ON milling_queue(facility_id, position) WHERE status = 'queued';

-- v3.5.3 §10 — traguardi una tantum, premi separati dai ricavi operativi (idempotenti per azienda + traguardo + soglia).
CREATE TABLE company_achievements (
  company_id    uuid NOT NULL,
  achievement   text NOT NULL,
  threshold     numeric NOT NULL,
  prize         numeric(14,2) NOT NULL,
  reached_at    timestamptz NOT NULL,
  config_version text NOT NULL,
  PRIMARY KEY (company_id, achievement, threshold)
);
