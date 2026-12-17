import {describe,it,expect} from 'vitest';
import {verifiedQuantity} from '../../packages/database/src/services/v3522/verified-quantity';

describe('Patch 7 C — MAX per quantità verificata',()=>{
  it('nessuna disponibilità, nessuna chiamata',async()=>{let calls=0;expect(await verifiedQuantity(0,async()=>{calls++;return 1;})).toEqual({quantity:0,value:null});expect(calls).toBe(0);});
  it('tetto interamente disponibile, una sola prova',async()=>{const tried:number[]=[];expect(await verifiedQuantity(200,async n=>{tried.push(n);return {n};})).toEqual({quantity:200,value:{n:200}});expect(tried).toEqual([200]);});
  it('ricerca il maggiore prefisso autorizzabile',async()=>{const tried:number[]=[];const result=await verifiedQuantity(10000,async n=>{tried.push(n);return n<=537?`quote:${n}`:null;});expect(result).toEqual({quantity:537,value:'quote:537'});expect(tried.length).toBeLessThan(17);});
  it('nessuna quantità autorizzabile',async()=>{expect(await verifiedQuantity(200,async()=>null)).toEqual({quantity:0,value:null});});
  it('non confonde errori inattesi con disponibilità insufficiente',async()=>{await expect(verifiedQuantity(10,async()=>{throw new Error('DB offline');})).rejects.toThrow('DB offline');});
  it('rifiuta un limite non intero o negativo',async()=>{await expect(verifiedQuantity(-1,async()=>null)).rejects.toThrow(RangeError);await expect(verifiedQuantity(3.2,async()=>null)).rejects.toThrow(RangeError);});
});
