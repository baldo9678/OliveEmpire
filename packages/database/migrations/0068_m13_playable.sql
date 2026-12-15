-- M13-PLAYABLE: stato di aggregazione «partial_ready» (gruppo HoReCa incompleto spedito alla chiusura della finestra).
-- Solo ampliamento del vincolo; nessun dato modificato.
ALTER TABLE com_b2b_orders DROP CONSTRAINT IF EXISTS com_b2b_orders_aggregation_status_check;
ALTER TABLE com_b2b_orders ADD CONSTRAINT com_b2b_orders_aggregation_status_check
  CHECK (aggregation_status IS NULL OR aggregation_status IN ('open','pallet_ready','below_pallet','partial_ready'));
