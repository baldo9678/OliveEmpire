-- v3.5.1 §11 (M21a) — tutorial in un mondo isolato per giocatore: clock virtuale solo lì, motore reale,
-- nessun effetto sul mondo pubblico (ledger, scorte, NPC, scheduler, prezzi, classifiche).
ALTER TABLE worlds ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'public' CHECK (kind IN ('public','tutorial'));
ALTER TABLE worlds ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES users(id);
ALTER TABLE worlds ADD CONSTRAINT worlds_tutorial_owner CHECK ((kind = 'tutorial') = (owner_user_id IS NOT NULL));

CREATE TABLE tutorial_sessions (
  id                 uuid PRIMARY KEY,
  user_id            uuid NOT NULL REFERENCES users(id),
  world_id           uuid NOT NULL UNIQUE REFERENCES worlds(id),
  company_id         uuid REFERENCES companies(id),
  path               text NOT NULL CHECK (path IN ('A','B','C','D')),
  definition_version text NOT NULL,
  seed               text NOT NULL,
  virtual_now        timestamptz NOT NULL,
  status             text NOT NULL CHECK (status IN ('active','closed')),
  created_at         timestamptz NOT NULL,
  expires_at         timestamptz NOT NULL,
  closed_at          timestamptz
);
-- Una sola sessione attiva per giocatore (una nuova sessione = replay da zero).
CREATE UNIQUE INDEX tutorial_sessions_active ON tutorial_sessions(user_id) WHERE status = 'active';

-- Avanzamento per versione della definizione: completamento o salto, mai ricompense economiche.
CREATE TABLE tutorial_progress (
  user_id            uuid NOT NULL REFERENCES users(id),
  definition_version text NOT NULL,
  lesson_id          text NOT NULL,
  completed_at       timestamptz,
  skipped_at         timestamptz,
  last_checkpoint    jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at         timestamptz NOT NULL,
  PRIMARY KEY (user_id, definition_version, lesson_id)
);

-- Eventi didattici idempotenti (un evento ripetuto non duplica l'avanzamento).
CREATE TABLE tutorial_events (
  session_id  uuid NOT NULL REFERENCES tutorial_sessions(id),
  event_key   text NOT NULL,
  lesson_id   text NOT NULL,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (session_id, event_key)
);
