import { describe, expect, it } from 'vitest';
import { addSelection } from '../src/ui/operational-selection';
describe('selezione cumulativa UX', () => {
  it('mantiene gruppi precedenti senza duplicati', () => expect(addSelection(['a','b'],['b','c'],100)).toEqual(['a','b','c']));
  it('rispetta il limite del server e l’ordine esplicito', () => expect(addSelection(['a','b'],['c','d'],3)).toEqual(['a','b','c']));
  it('non modifica gli array di origine', () => { const a=['a']; addSelection(a,['b'],2); expect(a).toEqual(['a']); });
});
