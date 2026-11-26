-- Eventi programmati annullati prima dell'esecuzione (es. scadenza di un ordine già ritirato):
-- non si elaborano e restano nello storico con il loro stato.
ALTER TYPE event_status ADD VALUE IF NOT EXISTS 'cancelled';
