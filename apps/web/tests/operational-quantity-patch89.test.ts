import { describe, expect, it } from 'vitest';
import { maxStepQuantity } from '../src/ui/operational-quantity';
describe('Patch 8–9: MAX scorte/offerta (non fattibilità)', () => {
  it('rispetta la disponibilità e i multipli esatti', () => {
    expect(maxStepQuantity(1599, 150)).toBe('1500');
    expect(maxStepQuantity(0.3, 0.1)).toBe('0.3');
    expect(maxStepQuantity(1.05, 0.1)).toBe('1');
    expect(maxStepQuantity(149.99, 150)).toBe('0');
    expect(maxStepQuantity(1e-7, 1e-8)).toBe('0.0000001');
  });
  it('rispetta il limite API e rifiuta input non validi', () => {
    expect(maxStepQuantity(2e9, 3)).toBe('999999999');
    expect(maxStepQuantity(1, 0)).toBe('0');
    expect(maxStepQuantity(Infinity, 1)).toBe('0');
  });
});
