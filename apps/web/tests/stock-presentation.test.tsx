import {renderToStaticMarkup} from 'react-dom/server';
import {StockArt} from '../src/features/pages/warehouse/StockArt';
import {describe,expect,it} from 'vitest';
import {emptyFormatName,packagingIllustration,readableFormat,readableLocation,stockTitle,wholeAvailable} from '../src/features/pages/warehouse/stock-presentation';
const base={product:'OIL',category:'EVO',formatId:'PK05',location:{type:'site_warehouse',name:'Magazzino d96ae827-6990-4184-a18d-4fb5c952c263'},available:4,netPerUnit:.5};
describe('presentazione scorte',()=>{
 it('descrive i prodotti confezionati senza mostrare codici o UUID',()=>{
  expect(stockTitle(base)).toBe('Olio · EVO · Bottiglia 500 ml');
  expect(stockTitle({...base,formatId:'PK06'})).toContain('Bottiglia 1 L');
  expect(stockTitle({...base,formatId:'PK07'})).toContain('Latta 5 L');
  expect(readableLocation(base.location)).toBe('Magazzino della sede');
  expect(readableFormat('PK99')).toBe('Formato non disponibile');
 });
 it('distingue imballaggi vuoti da merce confezionata',()=>{
  expect(stockTitle({...base,product:'PACKAGING',category:'PK07',formatId:null})).toBe('Latte vuote da 5 L');
  expect(emptyFormatName('PK01')).toBe('Vasetti vuoti da 500 g');
  expect(emptyFormatName('PK05')).toBe('Bottiglie vuote da 500 ml');
  expect(packagingIllustration('PK07')).toBe('pallet-latte-vuote.webp');
  expect(packagingIllustration('PK01')).toBe('pallet-vasetti-vuoti.webp');
  expect(packagingIllustration('PK03')).toBe('pallet-secchielli-vuoti.webp');
  expect(packagingIllustration('PK05')).toBe('pallet-bottiglie-vuote.webp');
  expect(renderToStaticMarkup(<StockArt product="PACKAGING" format="PK07"/>)).toContain('/oe-riviera/pallet-latte-vuote.webp');
 });
 it('conta confezioni intere sulla disponibilità attuale di ciascun lotto',()=>{
  expect(wholeAvailable([{...base,available:4},{...base,available:1.1}])).toBe(10);
  expect(wholeAvailable([{...base,available:.3},{...base,available:.3}])).toBe(0);
  expect(wholeAvailable([{...base,netPerUnit:null}])).toBeNull();
 });
});
