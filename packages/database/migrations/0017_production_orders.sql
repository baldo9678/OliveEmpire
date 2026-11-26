-- v3.5.1 §8.3–8.4: ordine commerciale di produzione. Un avvio del giocatore; il server concatena le
-- sottofasi tecniche (lavorazioni finali ed eventuale confezionamento) come operazioni ordinarie.
CREATE TABLE production_orders (
  id            uuid PRIMARY KEY,
  world_id      uuid NOT NULL REFERENCES worlds(id),
  company_id    uuid NOT NULL REFERENCES companies(id),
  facility_id   uuid REFERENCES facilities(id),
  recipe        text NOT NULL,
  base_product  text NOT NULL,
  status        text NOT NULL CHECK (status IN ('running','paused','completed','cancelled')),
  steps         jsonb NOT NULL,
  current_step  integer NOT NULL DEFAULT 0,
  pause_reason  text,
  started_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  completed_at  timestamptz
);
CREATE INDEX production_orders_company ON production_orders(company_id, created_at DESC);
