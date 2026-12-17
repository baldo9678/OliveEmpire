import { describe, expect, it } from 'vitest';
import { DraftStore, draftScope, numeric, oneOf, validatedDraft } from '../src/ui/operational-presets';
const schema = { format: oneOf('PK05','PK06'), units: numeric(1,10000,true) };
const key = (world='w', company='c', user='u', context='olio') => draftScope(user,world,company,'packaging',context);
describe('configurazioni operative Patch 8+9 D', () => {
  it('conserva solo parametri autorizzati dallo schema', () => expect(validatedDraft({format:'PK05',units:'600',lotId:'old',quoteToken:'old',price:'12'},schema)).toEqual({format:'PK05',units:'600'}));
  it('rifiuta formati incompatibili', () => expect(validatedDraft({format:'PK01',units:'600'},schema)).toBeNull());
  it('rifiuta quantità non intere, vuote o non finite', () => {for(const units of ['',' ','NaN','Infinity','1.2','0','10001']) expect(validatedDraft({format:'PK05',units},schema)).toBeNull();});
  it('separa account, mondo, azienda e contesto', () => {const s=new DraftStore();s.save(key(),{format:'PK05',units:'600'},schema);for(const k of [key('x'),key('w','x'),key('w','c','x'),key('w','c','u','olive')])expect(s.read(k,schema)).toBeNull();});
  it('rivalida la configurazione sul catalogo corrente', () => {const s=new DraftStore();s.save(key(),{format:'PK05',units:'600'},schema);expect(s.read(key(),{...schema,format:oneOf('PK06')})).toBeNull();});
  it('non condivide oggetti mutabili', () => {const s=new DraftStore(),d={format:'PK05',units:'600'};s.save(key(),d,schema);d.units='999';s.read(key(),schema)!.units='888';expect(s.read(key(),schema)?.units).toBe('600');});
  it('dimentica configurazioni e limita memoria', () => {const s=new DraftStore(1),d={format:'PK05',units:'600'};s.save('a',d,schema);s.save('b',d,schema);expect(s.read('a',schema)).toBeNull();s.remove('b');expect(s.read('b',schema)).toBeNull();});
});
