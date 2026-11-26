-- Olive Empire — Migrazione 0001: fondamenta
-- Cataloghi versionati, mondi e annate, utenti/sessioni/abbonamenti, aziende,
-- contabilità in partita doppia con vincoli DB, scheduler persistente, outbox, idempotenza.
-- Riferimenti: manuale v1.2 §3, §4, §17, §19, §20, §21.

-- =====================================================================
-- Enum
-- =====================================================================
CREATE TYPE unit AS ENUM ('kg','l','unit','ha','m2','m3','pallet','h');
CREATE TYPE world_status AS ENUM ('active','paused','closed');
CREATE TYPE clock_mode AS ENUM ('real','virtual');
CREATE TYPE season_status AS ENUM ('open','closing','closed');
CREATE TYPE user_status AS ENUM ('active','suspended','deleted');
CREATE TYPE plan_code AS ENUM ('base','premium');
CREATE TYPE company_status AS ENUM ('operating','observation','distress','restructuring','liquidation','liquidated');
CREATE TYPE company_role AS ENUM ('owner','manager','viewer');
CREATE TYPE account_type AS ENUM ('asset','contra_asset','liability','equity','revenue','expense');
CREATE TYPE reservation_state AS ENUM ('active','consumed','released');
CREATE TYPE event_status AS ENUM ('pending','running','completed','dead');

-- =====================================================================
-- Funzioni di servizio
-- =====================================================================
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'tabella % immutabile: usare storno e nuova registrazione', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- =====================================================================
-- Cataloghi versionati (§20: separare template da istanze)
-- =====================================================================
CREATE TABLE balance_versions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version          text NOT NULL UNIQUE,
  effective_season integer NOT NULL DEFAULT 1 CHECK (effective_season >= 1),
  config_hash      char(64) NOT NULL,
  config           jsonb NOT NULL,
  changelog        text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE regions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  code               text NOT NULL,
  name               text NOT NULL,
  country            char(2) NOT NULL,
  wage_index         numeric(8,2) NOT NULL CHECK (wage_index > 0),
  water_risk         numeric(5,2) NOT NULL CHECK (water_risk BETWEEN 0 AND 100),
  vocation           text NOT NULL,
  alpha_enabled      boolean NOT NULL DEFAULT false,
  climate_profile    jsonb NOT NULL DEFAULT '{}'::jsonb,
  logistics_profile  jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (balance_version_id, code)
);

CREATE TABLE cultivars (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id  uuid NOT NULL REFERENCES balance_versions(id),
  code                text NOT NULL,
  name                text NOT NULL,
  use                 text NOT NULL CHECK (use IN ('oil','table','mixed')),
  yield_kg_ha         numeric(20,6) NOT NULL CHECK (yield_kg_ha > 0),
  oil_yield           numeric(8,6) NOT NULL CHECK (oil_yield > 0 AND oil_yield < 1),
  mean_fruit_weight_g numeric(10,4) NOT NULL CHECK (mean_fruit_weight_g > 0),
  nursery_multiplier  numeric(8,4) NOT NULL CHECK (nursery_multiplier > 0),
  alpha_enabled       boolean NOT NULL DEFAULT false,
  traits              jsonb NOT NULL DEFAULT '{}'::jsonb,
  allowed_systems     text[] NOT NULL,
  UNIQUE (balance_version_id, code)
);

CREATE TABLE planting_systems (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id    uuid NOT NULL REFERENCES balance_versions(id),
  code                  text NOT NULL,
  name                  text NOT NULL,
  trees_per_ha          integer NOT NULL CHECK (trees_per_ha > 0),
  yield_multiplier      numeric(8,4) NOT NULL CHECK (yield_multiplier > 0),
  setup_cost_ha         numeric(18,2) NOT NULL CHECK (setup_cost_ha >= 0),
  full_production_years integer NOT NULL CHECK (full_production_years > 0),
  age_curve             jsonb NOT NULL,
  constraints           jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (balance_version_id, code)
);

CREATE TABLE nursery_catalog (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  cultivar_id        uuid NOT NULL REFERENCES cultivars(id),
  planting_system_id uuid NOT NULL REFERENCES planting_systems(id),
  age                integer NOT NULL CHECK (age BETWEEN 1 AND 10),
  price_per_tree     numeric(20,6) NOT NULL CHECK (price_per_tree > 0),
  UNIQUE (balance_version_id, cultivar_id, planting_system_id, age)
);

-- Template di terreni vuoti: tutte le combinazioni regione×fertilità×acqua×pendenza,
-- disponibilità non esauribile (R §5). La superficie (1–30 ha) è scelta all'acquisto.
CREATE TABLE property_catalog (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id    uuid NOT NULL REFERENCES balance_versions(id),
  region_id             uuid NOT NULL REFERENCES regions(id),
  land_type             text NOT NULL CHECK (land_type IN ('empty','planted','industrial')),
  fertility             text NOT NULL,
  water_access          text NOT NULL,
  slope                 text NOT NULL,
  min_hectares          numeric(10,4) NOT NULL CHECK (min_hectares > 0),
  max_hectares          numeric(10,4) NOT NULL CHECK (max_hectares >= min_hectares),
  base_price_per_ha     numeric(18,2) NOT NULL CHECK (base_price_per_ha > 0),
  fertility_multiplier  numeric(8,4) NOT NULL CHECK (fertility_multiplier > 0),
  water_multiplier      numeric(8,4) NOT NULL CHECK (water_multiplier > 0),
  slope_multiplier      numeric(8,4) NOT NULL CHECK (slope_multiplier > 0),
  acquisition_fee_rate  numeric(8,6) NOT NULL CHECK (acquisition_fee_rate >= 0),
  planted_template      jsonb,
  UNIQUE (balance_version_id, region_id, land_type, fertility, water_access, slope)
);

CREATE TABLE operation_costs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  operation_type     text NOT NULL,
  name               text NOT NULL,
  unit               unit NOT NULL,
  labor              numeric(20,6) NOT NULL CHECK (labor >= 0),
  material           numeric(20,6) NOT NULL CHECK (material >= 0),
  machinery          numeric(20,6) NOT NULL CHECK (machinery >= 0),
  total              numeric(20,6) NOT NULL CHECK (total = labor + material + machinery),
  UNIQUE (balance_version_id, operation_type)
);

CREATE TABLE official_olive_categories (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  balance_version_id      uuid NOT NULL REFERENCES balance_versions(id),
  code                    text NOT NULL,
  name                    text NOT NULL,
  min_fruits_per_kg       integer,
  max_fruits_per_kg       integer,
  base_price              numeric(20,6) NOT NULL CHECK (base_price > 0),
  reference_tons_per_1000 numeric(20,6) NOT NULL CHECK (reference_tons_per_1000 > 0),
  UNIQUE (balance_version_id, code)
);

-- =====================================================================
-- Mondi e annate
-- =====================================================================
CREATE TABLE worlds (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL UNIQUE,
  epoch_at           timestamptz NOT NULL,
  season_seconds     integer NOT NULL DEFAULT 604800 CHECK (season_seconds = 604800),
  initial_capital    numeric(18,2) NOT NULL DEFAULT 250000.00 CHECK (initial_capital = 250000.00),
  tax_rate           numeric(6,4) NOT NULL CHECK (tax_rate >= 0 AND tax_rate < 1),
  status             world_status NOT NULL DEFAULT 'active',
  clock_mode         clock_mode NOT NULL DEFAULT 'real',
  balance_version_id uuid NOT NULL REFERENCES balance_versions(id),
  seed               text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- I §3: epoch allineata a lunedì 00:00 UTC
  CONSTRAINT worlds_epoch_monday_utc CHECK (
    extract(isodow FROM epoch_at AT TIME ZONE 'UTC') = 1
    AND (epoch_at AT TIME ZONE 'UTC') = date_trunc('day', epoch_at AT TIME ZONE 'UTC')
  )
);

CREATE TABLE world_regions (
  world_id  uuid NOT NULL REFERENCES worlds(id),
  region_id uuid NOT NULL REFERENCES regions(id),
  enabled   boolean NOT NULL DEFAULT true,
  PRIMARY KEY (world_id, region_id)
);

CREATE TABLE seasons (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id  uuid NOT NULL REFERENCES worlds(id),
  season_no integer NOT NULL CHECK (season_no >= 1),
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  status    season_status NOT NULL DEFAULT 'open',
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  UNIQUE (world_id, season_no),
  CHECK (ends_at = starts_at + interval '604800 seconds')
);

CREATE TABLE macro_states (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL REFERENCES worlds(id),
  season_no    integer NOT NULL CHECK (season_no >= 1),
  base_rate    numeric(10,6) NOT NULL CHECK (base_rate BETWEEN 0 AND 1),
  inflation    numeric(10,6) NOT NULL,
  growth       numeric(10,6) NOT NULL,
  output_gap   numeric(10,6) NOT NULL,
  demand_index numeric(10,4) NOT NULL CHECK (demand_index > 0),
  energy_index numeric(10,4) NOT NULL CHECK (energy_index > 0),
  labor_index  numeric(10,4) NOT NULL CHECK (labor_index > 0),
  source       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (world_id, season_no)
);

-- =====================================================================
-- Utenti, credenziali, sessioni, abbonamenti
-- =====================================================================
CREATE TABLE users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject text NOT NULL UNIQUE,
  email        text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name text NOT NULL,
  timezone     text NOT NULL DEFAULT 'Europe/Rome',
  status       user_status NOT NULL DEFAULT 'active',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Credenziali del provider "local" (scrypt). Separate da users per minimizzare l'esposizione.
CREATE TABLE user_credentials (
  user_id       uuid PRIMARY KEY REFERENCES users(id),
  password_hash text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  token_hash char(64) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text,
  ip         inet
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

-- Server-authoritative (§20). Nessuna riga = piano base.
CREATE TABLE subscriptions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  plan         plan_code NOT NULL,
  valid_from   timestamptz NOT NULL,
  valid_until  timestamptz,
  provider_ref text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until > valid_from)
);
CREATE INDEX subscriptions_user_idx ON subscriptions(user_id, valid_from DESC);

-- =====================================================================
-- Aziende
-- =====================================================================
CREATE TABLE companies (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id               uuid NOT NULL REFERENCES worlds(id),
  owner_user_id          uuid REFERENCES users(id),
  name                   text NOT NULL,
  headquarters_region_id uuid NOT NULL REFERENCES regions(id),
  is_npc                 boolean NOT NULL DEFAULT false,
  is_initial             boolean NOT NULL DEFAULT false,
  strategy               text,
  status                 company_status NOT NULL DEFAULT 'operating',
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, world_id),
  CHECK (is_npc = (owner_user_id IS NULL)),
  CHECK (NOT (is_npc AND is_initial))
);
CREATE UNIQUE INDEX companies_world_name_uq ON companies(world_id, lower(name));
-- Una sola azienda iniziale (capitale 250k) per utente per mondo: impedisce il doppio capitale
-- anche con retry o chiavi di idempotenza diverse (§23).
CREATE UNIQUE INDEX companies_initial_per_user_uq ON companies(world_id, owner_user_id) WHERE is_initial;

CREATE TABLE company_members (
  company_id uuid NOT NULL REFERENCES companies(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  role       company_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);

-- =====================================================================
-- Contabilità in partita doppia (§17, §20)
-- =====================================================================
CREATE TABLE accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL,
  company_id   uuid NOT NULL,
  code         text NOT NULL,
  type         account_type NOT NULL,
  name         text NOT NULL,
  -- Saldo proiettato, aggiornato nella stessa transazione dal trigger sulle righe; riconciliabile.
  debit_total  numeric(18,2) NOT NULL DEFAULT 0 CHECK (debit_total >= 0),
  credit_total numeric(18,2) NOT NULL DEFAULT 0 CHECK (credit_total >= 0),
  balance      numeric(18,2) NOT NULL DEFAULT 0,
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, code),
  UNIQUE (id, company_id)
);

CREATE TABLE journal_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id     uuid NOT NULL,
  company_id   uuid NOT NULL,
  event_id     text NOT NULL,
  posting_key  text NOT NULL,
  effective_at timestamptz NOT NULL,
  description  text NOT NULL,
  reverses_entry_id uuid REFERENCES journal_entries(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, event_id, posting_key),
  UNIQUE (id, company_id)
);
CREATE INDEX journal_entries_company_time_idx ON journal_entries(company_id, effective_at DESC, id);

CREATE TABLE journal_lines (
  id         bigserial PRIMARY KEY,
  entry_id   uuid NOT NULL,
  company_id uuid NOT NULL,
  account_id uuid NOT NULL,
  line_no    smallint NOT NULL CHECK (line_no >= 1),
  debit      numeric(18,2) NOT NULL DEFAULT 0,
  credit     numeric(18,2) NOT NULL DEFAULT 0,
  -- Il conto appartiene alla stessa azienda della registrazione (FK composite).
  FOREIGN KEY (entry_id, company_id) REFERENCES journal_entries(id, company_id),
  FOREIGN KEY (account_id, company_id) REFERENCES accounts(id, company_id),
  UNIQUE (entry_id, line_no),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX journal_lines_account_idx ON journal_lines(account_id);

-- Immutabilità del ledger.
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Saldo proiettato nella stessa transazione.
CREATE FUNCTION apply_journal_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE accounts a
     SET debit_total  = a.debit_total + NEW.debit,
         credit_total = a.credit_total + NEW.credit,
         balance = CASE WHEN a.type IN ('asset','expense')
                        THEN (a.debit_total + NEW.debit) - (a.credit_total + NEW.credit)
                        ELSE (a.credit_total + NEW.credit) - (a.debit_total + NEW.debit) END
   WHERE a.id = NEW.account_id;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_lines_apply AFTER INSERT ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION apply_journal_line();

-- Dare = Avere e almeno due righe, verificato al commit (constraint trigger deferred).
CREATE FUNCTION check_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_entry uuid;
  v_debit numeric;
  v_credit numeric;
  v_lines integer;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry := NEW.id;
  ELSE
    v_entry := NEW.entry_id;
  END IF;
  SELECT coalesce(sum(debit),0), coalesce(sum(credit),0), count(*)
    INTO v_debit, v_credit, v_lines
    FROM journal_lines WHERE entry_id = v_entry;
  IF v_lines < 2 OR v_debit <> v_credit THEN
    RAISE EXCEPTION 'registrazione % non bilanciata (righe %, dare %, avere %)', v_entry, v_lines, v_debit, v_credit
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_entry_balanced();

-- Prenotazioni di cassa: available_cash = ledger_cash − reservations attive (§17).
CREATE TABLE cash_reservations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id    uuid NOT NULL,
  company_id  uuid NOT NULL,
  source_type text NOT NULL,
  source_id   text NOT NULL,
  amount      numeric(18,2) NOT NULL CHECK (amount > 0),
  state       reservation_state NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, world_id) REFERENCES companies(id, world_id),
  UNIQUE (company_id, source_type, source_id)
);
CREATE INDEX cash_reservations_active_idx ON cash_reservations(company_id) WHERE state = 'active';
CREATE TRIGGER cash_reservations_updated_at BEFORE UPDATE ON cash_reservations FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =====================================================================
-- Scheduler persistente a eventi discreti (§3, §21)
-- =====================================================================
CREATE TABLE scheduled_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id        uuid NOT NULL REFERENCES worlds(id),
  company_id      uuid REFERENCES companies(id),
  type            text NOT NULL,
  -- Clock logico dell'evento: l'handler usa questo istante, non il wall clock.
  execute_at      timestamptz NOT NULL,
  priority        integer NOT NULL,
  is_barrier      boolean NOT NULL DEFAULT false,
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          event_status NOT NULL DEFAULT 'pending',
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts    integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  -- Backoff dei retry: non sposta mai execute_at (ordine logico preservato).
  available_at    timestamptz NOT NULL DEFAULT '-infinity',
  locked_by       text,
  locked_until    timestamptz,
  last_error      text,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  UNIQUE (world_id, idempotency_key),
  CHECK ((status = 'running') = (locked_until IS NOT NULL))
);
CREATE INDEX scheduled_events_due_idx ON scheduled_events(execute_at, priority, id) WHERE status = 'pending';
CREATE INDEX scheduled_events_world_order_idx ON scheduled_events(world_id, execute_at, priority, id) WHERE status IN ('pending','running');
CREATE INDEX scheduled_events_lease_idx ON scheduled_events(locked_until) WHERE status = 'running';

-- Registro di ogni tentativo fallito (monitoraggio e dead-letter, §3).
CREATE TABLE scheduler_failures (
  id         bigserial PRIMARY KEY,
  event_id   uuid NOT NULL REFERENCES scheduled_events(id),
  attempt    integer NOT NULL,
  worker_id  text NOT NULL,
  error      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Outbox persistente per WebSocket (§19) e notifiche
-- =====================================================================
CREATE TABLE outbox (
  seq            bigserial PRIMARY KEY,
  event_id       uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  world_id       uuid NOT NULL REFERENCES worlds(id),
  company_id     uuid REFERENCES companies(id),
  type           text NOT NULL,
  aggregate_type text NOT NULL,
  aggregate_id   text NOT NULL,
  payload        jsonb NOT NULL,
  actor          text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  published_at   timestamptz
);
CREATE INDEX outbox_unpublished_idx ON outbox(seq) WHERE published_at IS NULL;
CREATE INDEX outbox_company_seq_idx ON outbox(company_id, seq);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id   uuid NOT NULL REFERENCES worlds(id),
  company_id uuid REFERENCES companies(id),
  user_id    uuid REFERENCES users(id),
  type       text NOT NULL,
  message    text NOT NULL,
  payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz,
  CHECK (company_id IS NOT NULL OR user_id IS NOT NULL)
);
CREATE INDEX notifications_company_idx ON notifications(company_id, created_at DESC);

-- =====================================================================
-- Idempotenza dei comandi (§19)
-- =====================================================================
CREATE TABLE idempotency_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id     text NOT NULL,
  command      text NOT NULL,
  key          text NOT NULL CHECK (length(key) BETWEEN 8 AND 128),
  request_hash char(64) NOT NULL,
  status_code  integer,
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_id, command, key)
);

-- =====================================================================
-- Audit di interventi amministrativi (§21)
-- =====================================================================
CREATE TABLE admin_audit_log (
  id         bigserial PRIMARY KEY,
  actor      text NOT NULL,
  action     text NOT NULL,
  target     text NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER admin_audit_log_immutable BEFORE UPDATE OR DELETE ON admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
