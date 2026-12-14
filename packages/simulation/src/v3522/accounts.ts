/**
 * M01-d — Piano dei conti v3.5.22 (Master §13 «Ledger»). Struttura contabile, non parametri di gioco.
 * I codici coincidono con il piano legacy dove il significato è lo stesso (stesse tabelle e stessi trigger di
 * quadratura); sono aggiunti i conti richiesti dal Master e assenti nel legacy.
 */
export type AccountTypeV3522 = 'asset' | 'contra_asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export const CHART_OF_ACCOUNTS_V3522: ReadonlyArray<{ code: string; name: string; type: AccountTypeV3522 }> = [
  { code: '1000', name: 'Liquidità', type: 'asset' },
  { code: '1100', name: 'Crediti clienti', type: 'asset' },
  { code: '1110', name: 'Incassi retail da riscuotere', type: 'asset' },
  { code: '1200', name: 'Materie prime (stock per lotto)', type: 'asset' },
  { code: '1210', name: 'WIP/semilavorati', type: 'asset' },
  { code: '1220', name: 'Prodotti finiti', type: 'asset' },
  { code: '1230', name: 'Packaging', type: 'asset' },
  { code: '1240', name: 'Colture in corso', type: 'asset' },
  { code: '1300', name: 'Depositi cauzionali versati', type: 'asset' },
  { code: '1500', name: 'Terreni (non ammortizzati)', type: 'asset' },
  { code: '1510', name: 'Impianti arborei e irrigui', type: 'asset' },
  { code: '1520', name: 'Edifici', type: 'asset' },
  { code: '1530', name: 'Macchinari e attrezzature', type: 'asset' },
  { code: '1590', name: 'Fondi ammortamento', type: 'contra_asset' },
  { code: '2000', name: 'Debiti fornitori', type: 'liability' },
  { code: '2100', name: 'Debiti finanziari', type: 'liability' },
  { code: '2150', name: 'Fido bancario utilizzato', type: 'liability' },
  { code: '2200', name: 'Debiti tributari', type: 'liability' },
  { code: '2300', name: 'Commissioni di canale da regolare', type: 'liability' },
  { code: '3000', name: 'Capitale', type: 'equity' },
  { code: '3100', name: 'Utili portati a nuovo', type: 'equity' },
  { code: '4000', name: 'Ricavi agricoli', type: 'revenue' },
  { code: '4100', name: 'Ricavi industriali', type: 'revenue' },
  { code: '4200', name: 'Ricavi prodotti finiti', type: 'revenue' },
  { code: '4900', name: 'Premi e donazioni (causale separata)', type: 'revenue' },
  { code: '4950', name: 'Plusvalenze da cessione cespiti', type: 'revenue' },
  { code: '5000', name: 'Costo del venduto', type: 'expense' },
  { code: '5100', name: 'Costi operativi diretti non capitalizzati', type: 'expense' },
  { code: '5200', name: 'Canoni di locazione', type: 'expense' },
  { code: '5300', name: 'Costi amministrativi e management', type: 'expense' },
  { code: '5400', name: 'Marketing e acquisizione clienti', type: 'expense' },
  { code: '5450', name: 'Commissioni commerciali di canale', type: 'expense' },
  { code: '5460', name: 'Penali commerciali (ritardi e fallimenti)', type: 'expense' },
  { code: '5600', name: 'Ammortamenti', type: 'expense' },
  { code: '5700', name: 'Ricerca e sviluppo', type: 'expense' },
  { code: '5750', name: 'Oneri finanziari', type: 'expense' },
  { code: '5800', name: 'Perdite su scorte deperite', type: 'expense' },
  { code: '5810', name: 'Svalutazione scorte (valore netto di realizzo)', type: 'expense' },
  { code: '5850', name: 'Quote e contributi consortili', type: 'expense' },
  { code: '5900', name: 'Imposte', type: 'expense' },
  { code: '5950', name: 'Minusvalenze da cessione cespiti', type: 'expense' },
];

export const ACCOUNT = { CASH: '1000', EQUITY_CAPITAL: '3000' } as const;
