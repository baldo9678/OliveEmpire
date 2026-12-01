import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry, DEFAULT_BALANCE_PATH, loadBalance, PendingParameterError } from '@olive/balance/v3522';
import { D } from '@olive/simulation';
import { supplierBalanceDue, supplierCreditAvailable, supplierCreditCeiling, supplierCreditTerms, supplierPaymentSplit, supplierScoreInitial } from '@olive/simulation/v3522';

/** P0-13 (Balance 3.5.22.6): funzioni pure del credito fornitori. */
const reg = loadBalance();

describe('P0-13 — massimale: 20% del patrimonio prudenziale positivo meno l’esposizione aperta', () => {
  it('formula approvata, mai negativa, zero con patrimonio nullo o negativo', () => {
    expect(supplierCreditCeiling(reg, 250_000).toFixed(2)).toBe('50000.00');
    expect(supplierCreditAvailable(reg, 250_000, 30_000).toFixed(2)).toBe('20000.00');
    expect(supplierCreditAvailable(reg, 250_000, 60_000).toFixed(2)).toBe('0.00'); // esposizione oltre il massimale: nessun valore negativo
    expect(supplierCreditAvailable(reg, 0, 0).toFixed(2)).toBe('0.00');
    expect(supplierCreditAvailable(reg, -10_000, 0).toFixed(2)).toBe('0.00');
    expect(supplierCreditCeiling(reg, '123456.789').toFixed(2)).toBe('24691.35'); // arrotondato per difetto al centesimo
  });

  it('anticipo minimo e giorno di saldo dal punteggio (market.supplier_credit invariato)', () => {
    expect(supplierScoreInitial(reg)).toBe(65);
    expect(supplierCreditTerms(reg, 65)).toMatchObject({ advance: D(0.5), balanceDay: 'Wednesday' });
    expect(supplierCreditTerms(reg, 0)).toMatchObject({ advance: D(1), balanceDay: 'Saturday' });
    expect(supplierCreditTerms(reg, 90)).toMatchObject({ advance: D(0.2), balanceDay: 'Thursday' });
  });

  it('ripartizione: credito = min(totale × (1 − anticipo), disponibile), liquidità per differenza, somma esatta', () => {
    const a = supplierPaymentSplit('1000.01', 0.5, 50_000);
    expect([a.creditEur.toFixed(2), a.cashEur.toFixed(2)]).toEqual(['500.00', '500.01']);
    const b = supplierPaymentSplit('70000.00', 0.5, '12345.67');
    expect([b.creditEur.toFixed(2), b.cashEur.toFixed(2)]).toEqual(['12345.67', '57654.33']);
    const c = supplierPaymentSplit('800.00', 1, 50_000);
    expect(c.creditEur.toFixed(2)).toBe('0.00');
  });

  it('scadenza al primo inizio del giorno di saldo successivo, sul calendario del mondo (epoch lunedì 00:00 UTC)', () => {
    const epoch = new Date('2026-11-30T00:00:00Z');
    expect(supplierBalanceDue(epoch, new Date('2026-11-30T02:00:00Z'), 'Wednesday').toISOString()).toBe('2026-12-02T00:00:00.000Z');
    expect(supplierBalanceDue(epoch, new Date('2026-12-02T00:00:00Z'), 'Wednesday').toISOString()).toBe('2026-12-09T00:00:00.000Z'); // strettamente dopo
    expect(supplierBalanceDue(epoch, new Date('2026-12-05T10:00:00Z'), 'Thursday').toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });

  it('negli snapshot 3.5.22.5 il massimale resta pending: nessun valore sostitutivo', () => {
    const raw = JSON.parse(readFileSync(join(dirname(DEFAULT_BALANCE_PATH), 'balance-history', 'Olive_Empire_Balance_v3.5.22.5.sha256-d7da0bd3.json'), 'utf8'));
    const old = createRegistry(raw, 'archivio', '', { allowHistorical: true });
    expect(() => supplierCreditCeiling(old, 250_000)).toThrow(PendingParameterError);
  });
});
