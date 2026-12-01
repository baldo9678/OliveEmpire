-- M05 (motore 3.5.22, Balance 3.5.22.5): confezionamento definitivo IM/CF (P0-18), ciclo di pulizia e riuso di fusti e
-- IBC (P0-19), reso automatico dei vuoti il giovedì alle 20:00 UTC (P0-20). Solo aggiunte e allargamenti di vincoli:
-- nessun dato esistente viene riscritto.

-- Lavori di confezionamento sulla linea IM/CF (Californiana: CF→ST nello stesso lavoro).
ALTER TABLE ind_jobs DROP CONSTRAINT ind_jobs_kind_check;
ALTER TABLE ind_jobs ADD CONSTRAINT ind_jobs_kind_check CHECK (kind IN ('cr','fr','secondary','transfer','pack'));
CREATE UNIQUE INDEX ind_jobs_pack_running ON ind_jobs(site_id, family) WHERE status = 'running' AND kind = 'pack';

-- Trasferimento di valore senza variazione di quantità (quota d'uso del contenitore, pulizia capitalizzata).
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_movement_type_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('harvest','purchase','sale','scrap','transfer_in','transfer_out','consume','produce','trade_in','trade_out','delivery','revalue'));
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_quantity_check;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_quantity_check CHECK (quantity <> 0 OR movement_type = 'revalue');

-- Stati del contenitore individuale: pieno, vuoto (nuovo), sporco, in pulizia, disponibile per il riutilizzo, presso la
-- controparte con obbligo di reso (proprietà invariata), ceduto (proprietà trasferita), dismesso.
ALTER TABLE pkg_containers DROP CONSTRAINT pkg_containers_status_check;
ALTER TABLE pkg_containers ADD CONSTRAINT pkg_containers_status_check
  CHECK (status IN ('empty','full','dirty','cleaning','clean','at_counterparty','in_transit','ceded','retired'));
ALTER TABLE pkg_containers ADD COLUMN cycle integer NOT NULL DEFAULT 0 CHECK (cycle >= 0);
ALTER TABLE pkg_containers ADD COLUMN pending_cleaning_eur numeric(14,4) NOT NULL DEFAULT 0 CHECK (pending_cleaning_eur >= 0);
ALTER TABLE pkg_container_events DROP CONSTRAINT pkg_container_events_kind_check;
ALTER TABLE pkg_container_events ADD CONSTRAINT pkg_container_events_kind_check
  CHECK (kind IN ('purchased','filled','emptied','ceded','dispatched','returned','cleaning','cleaned','retired','return_blocked'));
-- Una sola pulizia per ciclo effettivo (P0-19: costo applicato una volta per ciclo).
CREATE UNIQUE INDEX pkg_container_one_cleaning_per_cycle ON pkg_container_events(container_id, ((detail->>'cycle'))) WHERE kind = 'cleaning';

-- Obblighi di reso dei vuoti (P0-20). Creati dal contratto di vendita con reso (M06); elaborati dallo scheduler ogni
-- giovedì alle 20:00 UTC. Tratte con trasporto a carico del proprietario: bloccate finché manca la matrice (P0-09).
CREATE TABLE pkg_container_returns (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  world_id           uuid NOT NULL REFERENCES worlds(id),
  company_id         uuid NOT NULL REFERENCES companies(id),
  container_id       uuid NOT NULL REFERENCES pkg_containers(id),
  origin_site_id     uuid NOT NULL REFERENCES ind_sites(id),
  counterparty_kind  text NOT NULL,
  counterparty_ref   text NOT NULL,
  counterparty_district text,
  freight_payer      text NOT NULL CHECK (freight_payer IN ('counterparty','owner')),
  due_at             timestamptz NOT NULL,
  slot_at            timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','returned','blocked')),
  blocked_reason     text,
  processed_at       timestamptz,
  source_ref         text NOT NULL,
  created_at         timestamptz NOT NULL,
  UNIQUE (company_id, source_ref)
);
CREATE UNIQUE INDEX pkg_container_returns_open ON pkg_container_returns(container_id) WHERE status <> 'returned';
CREATE INDEX pkg_container_returns_slot ON pkg_container_returns(world_id, slot_at, status);
CREATE TRIGGER pkg_container_returns_engine BEFORE INSERT ON pkg_container_returns FOR EACH ROW EXECUTE FUNCTION assert_world_engine_v3522();
