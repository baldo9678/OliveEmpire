-- M11-S02 (Balance 3.5.22.14): vacanza con sospensione degli eventi interni, avvisi d'inattività, scadenza della scelta
-- della durata del piano da saturazione. Nessun dato di gioco reinizializzato.

-- ------------------------------------------------------------------------------------------------ vacanza
CREATE TABLE acct_vacations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id         uuid NOT NULL REFERENCES worlds(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  user_id          uuid NOT NULL REFERENCES users(id),
  started_at       timestamptz NOT NULL,
  requested_h      numeric(10,4) NOT NULL CHECK (requested_h > 0),
  planned_end_at   timestamptz NOT NULL,
  ended_at         timestamptz,
  end_kind         text CHECK (end_kind IN ('early','auto')),
  used_h           numeric(10,4),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  outcome          jsonb,
  acknowledged_at  timestamptz,
  idempotency_key  text NOT NULL,
  UNIQUE (company_id, idempotency_key),
  CHECK (planned_end_at > started_at),
  CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  CHECK (ended_at IS NULL OR (ended_at >= started_at AND ended_at <= planned_end_at))
);
CREATE UNIQUE INDEX acct_vacations_one_active ON acct_vacations(company_id) WHERE status = 'active';
CREATE INDEX acct_vacations_company ON acct_vacations(company_id, started_at);

-- Eventi interni sospesi: esclusi dall'esecuzione e dalle barriere finché la vacanza è attiva; al rientro slittano.
ALTER TABLE scheduled_events ADD COLUMN held_by uuid REFERENCES acct_vacations(id);
CREATE INDEX scheduled_events_held ON scheduled_events(held_by) WHERE held_by IS NOT NULL;

-- ------------------------------------------------------------------------------------------------ inattività
-- Un avviso per utente, periodo d'inattività (istante dell'ultimo accesso effettivo) e soglia: idempotente.
CREATE TABLE acct_inactivity_notices (
  user_id        uuid NOT NULL REFERENCES users(id),
  period_start   timestamptz NOT NULL,
  day            integer NOT NULL CHECK (day > 0),
  notified_at    timestamptz NOT NULL,
  notification_id uuid REFERENCES notifications(id),
  PRIMARY KEY (user_id, period_start, day)
);

-- ------------------------------------------------------------------------------------------------ piano da saturazione
ALTER TABLE fin_revolving ADD COLUMN saturation_plan_deadline_at timestamptz;

-- Annate di vacanza attraversate dall'appezzamento: l'identità (acquired_season_no) resta immutabile; l'età biologica
-- e il conteggio delle potature si leggono al netto di queste annate (nessuna crescita attribuita durante la vacanza).
ALTER TABLE agri_plot_state ADD COLUMN paused_annate integer NOT NULL DEFAULT 0 CHECK (paused_annate >= 0);
