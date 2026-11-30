-- M01-a (migrazione v3.5.22): versione del motore per mondo.
-- Migrazione additiva: i mondi esistenti restano sul motore legacy (v3.5.5 D2) senza alcuna modifica ai dati.
-- I worker, le API e la demo elaborano soltanto i mondi della propria versione di motore; un mondo non cambia
-- versione per UPDATE (il passaggio richiederà una procedura esplicita e tracciata, non prevista in questa fase).

ALTER TABLE worlds
  ADD COLUMN engine_version text NOT NULL DEFAULT 'legacy'
  CONSTRAINT worlds_engine_version_format CHECK (engine_version ~ '^(legacy|[0-9]+\.[0-9]+\.[0-9]+)$');

CREATE INDEX worlds_engine_version_idx ON worlds(engine_version, kind, status);

CREATE FUNCTION worlds_engine_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.engine_version IS DISTINCT FROM OLD.engine_version THEN
    RAISE EXCEPTION 'engine_version del mondo % non modificabile (% -> %)', OLD.id, OLD.engine_version, NEW.engine_version;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER worlds_engine_version_immutable
  BEFORE UPDATE OF engine_version ON worlds
  FOR EACH ROW EXECUTE FUNCTION worlds_engine_version_immutable();
