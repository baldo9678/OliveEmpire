import { describe, it, expect } from 'vitest';
import { allowedDrumProduct, drumProduct } from '../../packages/database/src/services/v3522/industrial-b2b';
describe('11D.2 prodotti in fusto', () => {
 it('ammette esclusivamente intere, schiacciate e denocciolate', () => {
  for(const p of ['intere','intere sfuse','schiacciate','denocciolate']) expect(allowedDrumProduct(p)).toBe(true);
  for(const p of ['affettate','marinate','condite','ripiene','pate','WIP ossidato',null,undefined]) expect(allowedDrumProduct(p)).toBe(false);
 });
 it('normalizza solo le intere e non confonde le lavorazioni', () => {
  expect(drumProduct('intere')).toBe('intere sfuse');
  expect(drumProduct('schiacciate')).not.toBe(drumProduct('denocciolate'));
  expect(drumProduct('denocciolate')).not.toBe(drumProduct('intere'));
 });
});
