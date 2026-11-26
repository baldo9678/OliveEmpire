-- Milestone 5 (ampiezza): certificazioni BIO, requisito di certificazione nelle commesse.

CREATE TABLE certifications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id              uuid NOT NULL REFERENCES worlds(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  scheme                text NOT NULL CHECK (scheme IN ('bio')),
  scope                 text NOT NULL CHECK (scope IN ('plot','facility')),
  plot_id               uuid REFERENCES land_plots(id),
  facility_id           uuid REFERENCES facilities(id),
  status                text NOT NULL CHECK (status IN ('converting','certified','revoked','lapsed')),
  started_season        integer NOT NULL,
  certified_from_season integer NOT NULL,
  last_renewed_season   integer NOT NULL,
  reason                text,
  created_at            timestamptz NOT NULL,
  ended_at              timestamptz,
  CHECK ((scope = 'plot' AND plot_id IS NOT NULL AND facility_id IS NULL) OR (scope = 'facility' AND facility_id IS NOT NULL AND plot_id IS NULL))
);
-- Una sola certificazione attiva per appezzamento o stabilimento e schema.
CREATE UNIQUE INDEX certifications_active_plot ON certifications(plot_id, scheme) WHERE status IN ('converting','certified') AND plot_id IS NOT NULL;
CREATE UNIQUE INDEX certifications_active_facility ON certifications(facility_id, scheme) WHERE status IN ('converting','certified') AND facility_id IS NOT NULL;
CREATE INDEX certifications_company ON certifications(company_id);

ALTER TABLE npc_purchase_orders ADD COLUMN certification text CHECK (certification IS NULL OR certification IN ('bio'));
