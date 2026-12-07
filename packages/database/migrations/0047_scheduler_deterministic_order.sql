-- Riproducibilità (M07-S02, priorità tecnica): a parità di istante logico e priorità l'ordine di esecuzione degli
-- eventi era deciso dall'UUID casuale (gen_random_uuid). Eventi concorrenti sulla stessa liquidità (es. più
-- INVOICE_DUE della stessa azienda allo stesso giorno di saldo) potevano quindi essere saldati in ordine diverso
-- tra due esecuzioni con stesso seed, Balance, stato e decisioni. Nuovo criterio di parità: ordine di
-- programmazione (sequenza monotona assegnata all'inserimento), deterministico quanto la sequenza delle decisioni.
-- Le righe esistenti ricevono la sequenza nell'ordine (created_at, id): nessun evento cambia istante o priorità.
ALTER TABLE scheduled_events ADD COLUMN seq bigint;
CREATE SEQUENCE scheduled_events_seq_seq OWNED BY scheduled_events.seq;
UPDATE scheduled_events s SET seq = o.n
  FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM scheduled_events) o
 WHERE o.id = s.id;
SELECT setval('scheduled_events_seq_seq', coalesce((SELECT max(seq) FROM scheduled_events), 0) + 1, false);
ALTER TABLE scheduled_events ALTER COLUMN seq SET DEFAULT nextval('scheduled_events_seq_seq');
ALTER TABLE scheduled_events ALTER COLUMN seq SET NOT NULL;
CREATE UNIQUE INDEX scheduled_events_seq_uidx ON scheduled_events(seq);
CREATE INDEX scheduled_events_due_seq_idx ON scheduled_events(execute_at, priority, seq) WHERE status = 'pending';
CREATE INDEX scheduled_events_world_order_seq_idx ON scheduled_events(world_id, execute_at, priority, seq) WHERE status IN ('pending','running');
