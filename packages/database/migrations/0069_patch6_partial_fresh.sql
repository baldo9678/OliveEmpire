-- Partial delivery: each destination lot identifies exactly one transfer; preserve historical rows.
ALTER TABLE agri_fresh_transfers DROP CONSTRAINT agri_fresh_transfers_from_lot_id_key;
ALTER TABLE agri_fresh_transfers ADD CONSTRAINT agri_fresh_transfers_to_lot_id_key UNIQUE(to_lot_id);
CREATE INDEX agri_fresh_transfers_from_lot_idx ON agri_fresh_transfers(from_lot_id);
