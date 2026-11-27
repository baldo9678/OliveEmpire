import { describe, expect, it } from 'vitest';
import { DomainError } from '@olive/shared';
import { normalizePosting, quoteEmptyLand, quoteNursery, signedBalance, toMoneyString } from '@olive/simulation';
import { balanceConfigHash, chartOfAccounts } from '@olive/balance';

const base = { companyId: 'c', eventId: 'e', postingKey: 'k', effectiveAt: new Date(), description: 'x' };

describe('double-entry rules (§17)', () => {
  it('accepts the initial capital entry', () => {
    const lines = normalizePosting({
      ...base,
      lines: [
        { accountCode: '1000', debit: '250000' },
        { accountCode: '3000', credit: '250000' },
      ],
    });
    expect(lines).toEqual([
      { accountCode: '1000', debit: '250000.00', credit: '0.00' },
      { accountCode: '3000', debit: '0.00', credit: '250000.00' },
    ]);
  });

  it('rejects unbalanced, one-line, two-sided, zero and sub-cent lines', () => {
    const bad = [
      [{ accountCode: '1000', debit: '10' }, { accountCode: '3000', credit: '9.99' }],
      [{ accountCode: '1000', debit: '10' }],
      [{ accountCode: '1000', debit: '10', credit: '10' }, { accountCode: '3000', credit: '0' }],
      [{ accountCode: '1000', debit: '0' }, { accountCode: '3000', credit: '0' }],
      [{ accountCode: '1000', debit: '0.001' }, { accountCode: '3000', credit: '0.001' }],
    ];
    for (const lines of bad) {
      expect(() => normalizePosting({ ...base, lines })).toThrow(DomainError);
    }
  });

  it('applies natural sign per account type', () => {
    expect(signedBalance('asset', '100', '30').toFixed(2)).toBe('70.00');
    expect(signedBalance('equity', '0', '250000').toFixed(2)).toBe('250000.00');
    expect(signedBalance('contra_asset', '0', '50').toFixed(2)).toBe('50.00');
  });

  it('chart of accounts has unique codes', () => {
    const codes = chartOfAccounts.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('balance hash is deterministic', () => {
    expect(balanceConfigHash()).toBe(balanceConfigHash());
    expect(balanceConfigHash()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('catalog quotes (§5, §6, §23)', () => {
  it('5 ha high fertility, high water, flat = €61.875 before fees', () => {
    const q = quoteEmptyLand({ hectares: 5, fertility: 'high', water: 'high', slope: 'flat' });
    expect(toMoneyString(q.landValue)).toBe('61875.00');
    expect(toMoneyString(q.acquisitionFee)).toBe('1237.50');
    expect(toMoneyString(q.total)).toBe('63112.50');
  });

  it('two different players get the identical price (pure function of catalog)', () => {
    const a = quoteEmptyLand({ hectares: 12, fertility: 'medium', water: 'none', slope: 'moderate' });
    const b = quoteEmptyLand({ hectares: 12, fertility: 'medium', water: 'none', slope: 'moderate' });
    expect(a.total.eq(b.total)).toBe(true);
  });

  it('rejects hectares outside 1–30', () => {
    expect(() => quoteEmptyLand({ hectares: 0, fertility: 'medium', water: 'medium', slope: 'flat' })).toThrow();
    expect(() => quoteEmptyLand({ hectares: 31, fertility: 'medium', water: 'medium', slope: 'flat' })).toThrow();
  });

  it('nursery 5 ha traditional Nocellara age 3: 750 trees, €6.900 (v3.5.3: 8 €/pianta × 1,15) + €10.000 + €37.500 neutral land = €54.400', () => {
    const n = quoteNursery({ hectares: 5, cultivarCode: 'nocellara', systemCode: 'traditional', age: 3 });
    expect(n.trees).toBe(750);
    expect(toMoneyString(n.treesCost)).toBe('6900.00');
    expect(toMoneyString(n.setupCost)).toBe('10000.00');
    const landQ = quoteEmptyLand({ hectares: 5, fertility: 'medium', water: 'medium', slope: 'flat' });
    // "terreno neutro" del test §23 = tutti i moltiplicatori 1; la pendenza pianeggiante vale 1,10
    // quindi il valore neutro si ricava dal prezzo base: 5 × 7.500.
    expect(toMoneyString(n.total.plus(5 * 7500))).toBe('54400.00');
    expect(toMoneyString(landQ.landValue)).toBe('41250.00');
  });

  it('nursery age outside 1–10 rejected; superintensive only for Arbequina', () => {
    expect(() => quoteNursery({ hectares: 1, cultivarCode: 'coratina', systemCode: 'traditional', age: 0 })).toThrow();
    expect(() => quoteNursery({ hectares: 1, cultivarCode: 'coratina', systemCode: 'traditional', age: 11 })).toThrow();
    expect(() => quoteNursery({ hectares: 1, cultivarCode: 'coratina', systemCode: 'superintensive', age: 3 })).toThrow();
    expect(quoteNursery({ hectares: 1, cultivarCode: 'arbequina', systemCode: 'superintensive', age: 3 }).trees).toBe(1600);
  });
});
