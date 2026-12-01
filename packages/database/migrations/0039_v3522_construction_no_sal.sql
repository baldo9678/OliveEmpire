-- 3.5.22.4 (decisione del proprietario che supera DEC-047): niente SAL per le nuove costruzioni industriali.
-- Preventivo completo, 100% della liquidità prenotata all'avvio (cash_reservations), pagamento integrale e iscrizione
-- dell'immobilizzazione al completamento, attivazione solo al completamento.
-- Cantieri avviati con il vecchio SAL (solo database di sviluppo/test): marcati `sal_legacy`; le tranche già pagate
-- restano contabilizzate, nessuna nuova tranche: il saldo residuo viene prenotato e pagato al completamento.
ALTER TABLE ind_constructions ADD COLUMN payment_scheme text NOT NULL DEFAULT 'full_at_completion' CHECK (payment_scheme IN ('full_at_completion','sal_legacy'));
UPDATE ind_constructions SET payment_scheme = 'sal_legacy';
ALTER TABLE ind_constructions ALTER COLUMN tranches DROP NOT NULL;
ALTER TABLE ind_constructions ADD COLUMN paid_at timestamptz;
