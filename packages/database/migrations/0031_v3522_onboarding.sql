-- M02 (migrazione v3.5.22): stato di onboarding dell'azienda nei mondi del motore 3.5.22.
-- Additiva: nessuna tabella legacy viene modificata. Registra la SCELTA starter (distretto/cultivar/sistema),
-- non l'assegnazione del terreno: l'appezzamento starter resta bloccato (DEC-012, età iniziale non definita;
-- appezzamenti v3.5.22 in M03). La scelta è definitiva (Master §3, «starter una volta»).
CREATE TABLE company_onboarding (
  company_id          uuid PRIMARY KEY REFERENCES companies(id),
  world_id            uuid NOT NULL REFERENCES worlds(id),
  starter_district_id text,
  starter_cultivar    text,
  starter_tech        text,
  starter_chosen_at   timestamptz,
  -- 'not_chosen' → 'choice_recorded_land_blocked' (M02) → 'assigned' (solo M03, dopo DEC-012)
  starter_land_status text NOT NULL DEFAULT 'not_chosen'
    CHECK (starter_land_status IN ('not_chosen', 'choice_recorded_land_blocked', 'assigned')),
  tutorial_status     text NOT NULL DEFAULT 'pending' CHECK (tutorial_status IN ('pending', 'completed', 'skipped')),
  tutorial_step       integer NOT NULL DEFAULT 0 CHECK (tutorial_step >= 0),
  completed_at        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((starter_land_status = 'not_chosen') = (starter_district_id IS NULL AND starter_cultivar IS NULL AND starter_tech IS NULL AND starter_chosen_at IS NULL))
);

CREATE TRIGGER company_onboarding_engine BEFORE INSERT ON company_onboarding
  FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();

CREATE FUNCTION company_onboarding_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.world_id <> OLD.world_id THEN
    RAISE EXCEPTION 'company_onboarding: identità immutabile';
  END IF;
  IF OLD.starter_land_status <> 'not_chosen' AND (
       NEW.starter_district_id IS DISTINCT FROM OLD.starter_district_id
    OR NEW.starter_cultivar    IS DISTINCT FROM OLD.starter_cultivar
    OR NEW.starter_tech        IS DISTINCT FROM OLD.starter_tech
    OR NEW.starter_chosen_at   IS DISTINCT FROM OLD.starter_chosen_at) THEN
    RAISE EXCEPTION 'company_onboarding: la scelta starter è definitiva';
  END IF;
  IF OLD.tutorial_status <> 'pending' AND NEW.tutorial_status <> OLD.tutorial_status THEN
    RAISE EXCEPTION 'company_onboarding: il tutorial è già concluso';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER company_onboarding_guard BEFORE UPDATE ON company_onboarding
  FOR EACH ROW EXECUTE FUNCTION company_onboarding_guard();
