-- Olive Empire — Migrazione 0051: commissioni commerciali di canale (DEC-124, decisione del proprietario 2026-12-07).
-- Ricavo lordo su 4200, credito lordo su 1100, commissione come costo commerciale separato sul conto 5450 (codice del
-- piano legacy «Commissioni di mercato», stesso significato: costo della vendita trattenuto dal canale), incasso netto.
-- Aliquote approvate in `packaging.commission`; la commissione è fissata alla fatturazione e applicata all'incasso
-- (Master §10: commissioni sul valore incassato). Nessuna aliquota modificata.
INSERT INTO accounts(world_id, company_id, code, type, name)
SELECT c.world_id, c.id, '5450', 'expense', 'Commissioni commerciali di canale'
  FROM companies c JOIN worlds w ON w.id = c.world_id
 WHERE w.engine_version = '3.5.22'
ON CONFLICT (company_id, code) DO NOTHING;

-- Crediti già emessi prima di DEC-124 restano senza commissione fissata (NULL): all'incasso l'aliquota viene letta dallo
-- snapshot Balance del mondo e persistita, mai sostituita con zero.
ALTER TABLE com_receivables
  ADD COLUMN commission_rate numeric(8,6) CHECK (commission_rate >= 0 AND commission_rate < 1),
  ADD COLUMN commission_eur  numeric(18,2) CHECK (commission_eur >= 0),
  ADD COLUMN net_collected_eur numeric(18,2) CHECK (net_collected_eur >= 0);
-- Crediti già incassati prima di DEC-124: la cassa ha ricevuto l'importo lordo (storico registrato, non riscritto).
UPDATE com_receivables SET net_collected_eur = amount_eur WHERE status = 'collected';
ALTER TABLE com_receivables
  ADD CONSTRAINT com_receivables_commission_pair CHECK ((commission_rate IS NULL) = (commission_eur IS NULL)),
  ADD CONSTRAINT com_receivables_commission_le CHECK (commission_eur IS NULL OR commission_eur <= amount_eur),
  ADD CONSTRAINT com_receivables_net CHECK ((status = 'collected') = (net_collected_eur IS NOT NULL));
