import { describe, expect, it } from 'vitest';
import { economicScenario } from '../../apps/web/src/features/pages/commercial/economic-math';
const base={quantity:1002,net:5,content:20,conversion:3,commission:.025,price:30,extra:100};
describe('Patch 7 E — scenario economico',()=>{
 it('conserva residuo e separa costo storico di riferimento e conversione',()=>{const r=economicScenario(base)!;expect(r.units).toBe(200);expect(r.residual).toBe(2);expect(r.material).toBe(4000);expect(r.incremental).toBe(700);expect(r.gross).toBe(6000);expect(r.fee).toBe(150);expect(r.contribution).toBe(1150);expect(r.breakEven).toBeCloseTo(23.5/.975);});
 it('prezzo ignoto non diventa zero',()=>{expect(economicScenario({...base,price:null})!.contribution).toBeNull();});
 it('commissione ignota non diventa zero',()=>{expect(economicScenario({...base,commission:null})!.breakEven).toBeNull();});
 it('rifiuta dati non finiti e negativi',()=>{expect(economicScenario({...base,quantity:Infinity})).toBeNull();expect(economicScenario({...base,extra:-1})).toBeNull();});
 it('quantità inferiore a una confezione',()=>{expect(economicScenario({...base,quantity:1})!.units).toBe(0);expect(economicScenario({...base,quantity:1})!.breakEven).toBeNull();});
});
