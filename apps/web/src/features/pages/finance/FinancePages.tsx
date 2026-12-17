import { useRef, useState } from 'react';
import { RevolvingCard } from '../research/ResearchS02';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc, formatDecimal } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi, useSession } from '../../session';

/**
 * M08-S01 — Finanza (OE-007), Bilancio aziendale (OE-031), Richiesta finanziamenti e fido (OE-030, dialogo).
 * Tutti i valori arrivano dal server, calcolati sui dati reali dell'azienda; il client non calcola importi.
 * Finanziamenti: simulazione per finalità (OE-030) e richiesta reale dalla conferma dell’acquisto (FinancingField); fido non attivabile (MIG-DISC-31).
 * M08-S03 — stato del credito, insolvenza e piano di rientro (OE-090, stato incorporato in OE-007).
 */
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const av = (v: React.ReactNode) => ({ status: 'available' as const, value: v });

// ------------------------------------------------------------------------------------------------ OE-007
interface Overview {
  asOf: string;
  liquidity: { bookEur: string; reservedEur: string; availableEur: string; reservations: Array<{ source: string; count: number; amountEur: string }> };
  equity: { bookEur: string; assetsEur: string; liabilitiesEur: string; note: string; prudential: { equityEur: string; assetsEur: string; nrvWriteDownEur: string; contractsChecked: number; operative: boolean; note: string }; guarantees: { status: string; reason: string; items: Array<{ loanId: string | null; kind: string; assetRef: string; valueEur: string; ltv: number; financeableEur: string; status: string }> } };
  receivables: { commercialGrossEur: string; commercialNetExpectedEur: string; retailToCollectEur: string; open: number };
  commercialCredit: { status: 'pending'; reason: string } | { status: 'ok' | 'blocked'; reason: string | null; ceilingEur: string; exposureEur: string; availableEur: string; payablesEur: string };
  bankCredit: { financialDebtEur: string; loansOutstandingEur: string; commitmentsEur: string; revolving: { grantedEur: string; usedEur: string; availableEur: string };
    loans: Array<{ id: string; product: string; purpose: string; outstandingEur: string; installmentEur: string; nextDueAt: string | null; overdueInstallments: number; status: string }>; rating: string; ratingScore: number; ratingDynamic: boolean; ratingReason: string; globalCapEur: string; capBasisEur: string; committedEur: string; capHeadroomEur: string; restructuredEur: string;
    subScores: { punctuality: number; serviceCapacity: number; equity: number; dscrHistorical: number | null; operatingCashFlowAvgEur: string | null; debtServiceEur: string; equityRatio: number | null; note: string } | null;
    ratingHistory: Array<{ seasonNo: number | null; kind: string; cls: string; score: number; reason: string; computedAt: string }>;
    creditStatus: { state: string } | null;
    products: Array<{ key: string; label: string; status: string; reason: string }> };
  schedule: Array<{ kind: 'receivable' | 'payable'; id: string; label: string; dueAt: string | null; amountEur: string; grossEur: string; direction: 'in' | 'out'; overdue: boolean; note: string | null }>;
  forecast: { horizonH: number; horizonAt: string; inEur: string; outEur: string; note: string };
}
const COLLATERAL: Record<string, string> = { land_plot: 'Terreno acquistato', site: 'Complesso industriale', site_expansion: 'Ampliamento della sede', ind_asset: 'Macchina o silos', asset_upgrade: 'Upgrade dell’asset', grove_renewal: 'Nuovo impianto arboreo' };
const SOURCE: Record<string, string> = { retail_build: 'Cantiere centro vendita', construction: 'Costruzioni', auction_bid: 'Offerte d’asta', market_order: 'Ordini di mercato' };
function FinanceBars({items}:{items:Array<{label:string;value:string|undefined}>}) {
 const valid=items.filter(x=>x.value!==undefined&&Number.isFinite(Number(x.value)));
 const scale=Math.max(1,...valid.map(x=>Math.abs(Number(x.value))));
 return <div className="oe-fin-bars">{items.map(x=>{const n=Number(x.value);return <div key={x.label}><div className="oe-fin-line"><span>{x.label}</span><strong>{x.value!==undefined&&Number.isFinite(n)?<Money value={x.value}/>: 'n.d.'}</strong></div>{x.value!==undefined&&Number.isFinite(n)?<div className="oe-fin-track" aria-hidden="true"><div className={n<0?'oe-fin-negative':'oe-fin-positive'} style={{width:`${Math.abs(n)/scale*100}%`}}/></div>:null}</div>})}</div>;
}
export function FinancePage() {
  const v = useApi<Overview>('/finance/overview');
  const [loanOpen, setLoanOpen] = useState(false); const ref = useRef<HTMLButtonElement>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento della situazione finanziaria" />;
  const d = v.data; const cc = d.commercialCredit; const bc = d.bankCredit;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Finanza</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)} · dati contabili dell’azienda</p></div>
        <div className="oe-row"><Link to="/finanza/bilancio">Apri bilancio</Link><Button ref={ref} variant="secondary" onClick={() => setLoanOpen(true)}>Simula credito</Button></div></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Liquidità contabile" value={av(<Money value={d.liquidity.bookEur} />)} scope="Conto 1000" />
        <KPI label="Liquidità prenotata" value={av(<Money value={d.liquidity.reservedEur} />)} scope="Impegni in corso" />
        <KPI label="Liquidità disponibile" value={av(<Money value={d.liquidity.availableEur} />)} scope="Contabile − prenotata" />
        <KPI label="Patrimonio netto contabile" value={av(<Money value={d.equity.bookEur} />)} scope="Attivo − passività" />
      </div>
      <div className="oe-grid oe-grid--2"><Card title="Cassa e impegni"><FinanceBars items={[{label:'Liquidità contabile',value:d.liquidity.bookEur},{label:'Riservata',value:d.liquidity.reservedEur},{label:'Disponibile',value:d.liquidity.availableEur}]}/><Link to="/finanza/previsione">Controlla i prossimi flussi</Link></Card><Card title="Solidità e credito"><FinanceBars items={[{label:'Attivo contabile',value:d.equity.assetsEur},{label:'Passività',value:d.equity.liabilitiesEur},{label:'Patrimonio netto',value:d.equity.bookEur},{label:'Margine cap bancario',value:bc.capHeadroomEur}]}/><p>Rating {bc.rating} · {bc.ratingReason}</p></Card></div>
      {d.liquidity.reservations.length ? <Card title="Liquidità prenotata">
        <DataTable caption="Prenotazioni attive" rowId={(r) => r.source} rows={d.liquidity.reservations} columns={[
          { key: 's', header: 'Origine', render: (r) => SOURCE[r.source] ?? r.source }, { key: 'n', header: 'Impegni', align: 'right', render: (r) => r.count },
          { key: 'a', header: 'Importo', align: 'right', render: (r) => <Money value={r.amountEur} /> }]} />
      </Card> : null}
      <div className="oe-grid oe-grid--2">
        <Card title="Credito commerciale (fornitori)">
          {cc.status === 'pending' ? <Banner tone="warning">{cc.reason}</Banner> : <>
            <p>Massimale <Money value={cc.ceilingEur} /> · esposizione <Money value={cc.exposureEur} /> · disponibile <Money value={cc.availableEur} /></p>
            <p className="oe-meta">Debiti verso fornitori (2000): <Money value={cc.payablesEur} />. Nessun interesse; non è un finanziamento bancario.</p>
            {cc.reason ? <Banner tone="warning">{cc.reason}</Banner> : null}
          </>}
          <Link to="/finanza/fornitori">Credito fornitori e scadenze</Link>
        </Card>
        <Card title="Credito bancario">
          <p>Debito finanziario (2100): <Money value={bc.financialDebtEur} /> · rating <strong>{bc.rating}</strong> ({bc.ratingScore}) {bc.ratingDynamic ? <StatusLabel state="committed" label="dinamico" /> : <StatusLabel state="locked" label="statico" reason={bc.ratingReason} />}</p>
          <p className="oe-meta">{bc.ratingReason}</p>
          {bc.subScores ? <p className="oe-meta">Valori correnti: puntualità P {formatDecimal(String(bc.subScores.punctuality), 2)} · capacità di servizio S {formatDecimal(String(bc.subScores.serviceCapacity), 2)}{bc.subScores.dscrHistorical !== null ? ` (DSCR storico ${formatDecimal(String(bc.subScores.dscrHistorical), 2)})` : ''} · patrimonio E {formatDecimal(String(bc.subScores.equity), 2)} · punteggio = 0,40·P + 0,35·S + 0,25·E. {bc.subScores.note}</p> : null}
          <p className="oe-meta">Cap complessivo <Money value={bc.globalCapEur} /> = max(0, patrimonio prudenziale <Money value={bc.capBasisEur} />) × coefficiente del rating · impegnato <Money value={bc.committedEur} /> (ristrutturazioni <Money value={bc.restructuredEur} />) · margine <Money value={bc.capHeadroomEur} /></p>
          {bc.products.map((p) => p.status === 'active' ? <p key={p.key}><StatusLabel state="committed" label={p.label} /> <span className="oe-meta">{p.reason}</span></p> : <LockedAction key={p.key} label={p.label} kind="parameter" reason={p.reason} />)}
        </Card>
      </div>
      <Card title="Patrimonio">
        <p>Patrimonio netto contabile <strong><Money value={d.equity.bookEur} /></strong></p>
        <p>Patrimonio prudenziale <strong><Money value={d.equity.prudential.equityEur} /></strong> {d.equity.prudential.operative ? '(base di rating, cap bancario e credito fornitori)' : '(non operativo per lo snapshot del mondo)'} · attivo prudenziale <Money value={d.equity.prudential.assetsEur} /> · svalutazione prudenziale <Money value={d.equity.prudential.nrvWriteDownEur} /> (nessuna scrittura contabile)</p>
        <p className="oe-meta">{d.equity.prudential.note}</p>
        <p className="oe-meta">{d.equity.guarantees.reason}</p>
        {d.equity.guarantees.items.length ? <DataTable caption="Garanzie bancarie" rowId={(r) => `${r.kind}-${r.assetRef}-${r.loanId ?? r.status}`} rows={d.equity.guarantees.items} columns={[
          { key: 'k', header: 'Bene', render: (r) => COLLATERAL[r.kind] ?? r.kind }, { key: 'v', header: 'Valore', align: 'right', render: (r) => <Money value={r.valueEur} /> },
          { key: 'l', header: 'LTV', align: 'right', render: (r) => `${Math.round(r.ltv * 100)}%` }, { key: 'f', header: 'Finanziabile', align: 'right', render: (r) => <Money value={r.financeableEur} /> },
          { key: 's', header: 'Stato', render: (r) => <StatusLabel state={r.status === 'active' ? 'committed' : 'running'} label={r.status === 'active' ? 'Attiva' : 'Riservata (erogazione al completamento)'} /> }]} /> : null}
      </Card>
      <Card title="Finanziamenti">
        <p className="oe-meta">Capitale residuo <Money value={bc.loansOutstandingEur} /> · impegni approvati non erogati <Money value={bc.commitmentsEur} /> · fido concesso <Money value={bc.revolving.grantedEur} />, utilizzato <Money value={bc.revolving.usedEur} />, disponibile <Money value={bc.revolving.availableEur} /> · <Link to="/finanza/previsione">Previsione liquidità e fido</Link></p>
        {bc.loans.length === 0 ? <EmptyState title="Nessun finanziamento" message="Nessun mutuo o finanziamento strumentale. Si richiedono dalla conferma dell’acquisto di terreni, sedi, ampliamenti, macchine, silos, upgrade e rinnovi degli impianti." /> :
          <DataTable caption="Finanziamenti" rowId={(r) => r.id} rows={bc.loans} columns={[
            { key: 'p', header: 'Prodotto', render: (r) => <Link to={`/finanza/finanziamenti/${r.id}`}>{PRODUCT[r.product] ?? r.product} · {purposeLabel(r.purpose)}</Link> },
            { key: 'o', header: 'Residuo', align: 'right', render: (r) => <Money value={r.outstandingEur} /> }, { key: 'i', header: 'Rata', align: 'right', render: (r) => <Money value={r.installmentEur} /> },
            { key: 'n', header: 'Prossima scadenza', render: (r) => (r.nextDueAt ? formatDateTimeUtc(r.nextDueAt) : '—') },
            { key: 's', header: 'Stato', render: (r) => <StatusLabel state={r.overdueInstallments ? 'failed' : r.status === 'active' ? 'committed' : 'completed'} label={r.overdueInstallments ? `${r.overdueInstallments} rate scadute` : r.status === 'active' ? 'In corso' : 'Estinto'} /> }]} />}
      </Card>
      <CreditStatusCard />
      <RevolvingCard />
      <Card title="Crediti verso clienti">
        <p>Crediti commerciali aperti (lordo, conto 1100): <Money value={d.receivables.commercialGrossEur} /> · incasso netto atteso <Money value={d.receivables.commercialNetExpectedEur} /> · incassi retail da riscuotere (1110): <Money value={d.receivables.retailToCollectEur} /></p>
      </Card>
      {d.schedule.length>0?<Card title="Prossimi impegni e incassi"><div className="oe-fin-timeline">{[...d.schedule].sort((a,b)=>(a.dueAt??'9999').localeCompare(b.dueAt??'9999')).slice(0,8).map(r=><article key={r.kind+r.id} className="oe-fin-event"><span>{r.dueAt?formatDateTimeUtc(r.dueAt):'Senza scadenza'} · {r.overdue?'Scaduto':r.direction==='in'?'Incasso atteso':'Uscita'}</span><strong>{r.label}</strong><span>{r.direction==='in'?'+':'−'}<Money value={r.amountEur}/></span></article>)}</div><small>Prime 8 voci in ordine di scadenza; registro completo sotto.</small></Card>:null}
      <Card title={`Scadenziario crediti e debiti · prossime ${d.forecast.horizonH} h: entrate ${formatDecimal(d.forecast.inEur, 2)} €, uscite ${formatDecimal(d.forecast.outEur, 2)} €`}>
        {d.schedule.length === 0 ? <EmptyState title="Nessuna scadenza" message="Nessun credito verso clienti né debito verso fornitori aperto." /> :
          <DataTable caption="Scadenziario" rowId={(r) => r.id} rows={d.schedule} columns={[
            { key: 'k', header: 'Tipo', render: (r) => (r.direction === 'in' ? 'Credito' : 'Debito') },
            { key: 'l', header: 'Descrizione', render: (r) => r.label },
            { key: 'd', header: 'Scadenza', render: (r) => (r.dueAt ? formatDateTimeUtc(r.dueAt) : 'senza scadenza') },
            { key: 'a', header: 'Importo', align: 'right', render: (r) => <><Money value={r.amountEur} />{r.grossEur !== r.amountEur ? <span className="oe-meta"> (lordo <Money value={r.grossEur} />)</span> : null}</> },
            { key: 's', header: 'Stato', render: (r) => <StatusLabel state={r.overdue ? 'failed' : 'committed'} label={r.overdue ? 'Scaduto' : r.note ?? 'Aperto'} /> }]} />}
        <p className="oe-meta">{d.forecast.note}</p>
      </Card>
      <p className="oe-meta">{d.equity.note}</p>
      {loanOpen ? <LoanDialog onClose={() => setLoanOpen(false)} returnFocusRef={ref} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-030
interface LoanQuote { product: string | null; rating: string; rate: number | null; ltvMax: number; ltvMaxEur: string; ownShareEur: string; durationRange: [number, number]; installmentEur: string | null; totalInterestEur: string | null;
  globalCapEur: string; capHeadroomEur: string; dscrMin: number | null; checks: Array<{ key: string; label: string; ok: boolean | null; detail: string }>; blocks: Array<{ code: string; reason: string }>;
  plan: Array<{ n: number; installmentEur: string; interestEur: string; principalEur: string; outstandingEur: string }>; classificationProposal: { product: string; note: string } | null }
interface Revolving { rating: string; rate: number | null; dscrTermEur: string | null; equityTermEur: string; revenueTermEur: string; revenueBasis: 'startup' | 'average'; annateUsed: number; capTermEur: string; upperBoundEur: string; blocks: Array<{ code: string; reason: string }> }
const PURPOSES: Array<[string, string]> = [['land', 'Terreno'], ['building', 'Edificio'], ['warehouse', 'Magazzino'], ['office', 'Uffici'], ['new_machine', 'Macchinario nuovo'], ['silo', 'Silo'], ['upgrade', 'Miglioria'], ['used_machine', 'Macchinario usato'], ['grove_renewal', 'Rinnovo impianto arboreo']];
export function LoanDialog({ onClose, returnFocusRef }: { onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const rv = useApi<Revolving>('/finance/revolving');
  const [purpose, setPurpose] = useState('building'); const [price, setPrice] = useState('100000'); const [req, setReq] = useState('70000'); const [years, setYears] = useState('10');
  const [q, setQ] = useState<LoanQuote | null>(null); const [err, setErr] = useState<string | null>(null);
  async function preview() {
    setErr(null);
    try { setQ(await post<LoanQuote>('/finance/loans/preview', { purpose, assetPriceEur: Number(price).toFixed(2), requestedEur: Number(req).toFixed(2), durationAnnate: Number(years) })); }
    catch (e) { setQ(null); setErr(msgOf(e, 'Preventivo non disponibile')); }
  }
  const reasons = q ? [...q.blocks.map((b) => b.reason), 'La richiesta si conferma dall’acquisto del bene da finanziare (terreno, sede, ampliamento, macchina, silos, upgrade, rinnovo): la garanzia è il bene acquistato'].join(' · ') : 'Calcola prima il preventivo';
  return (
    <ConfirmDialog open title="Simulazione finanziamenti e fido" object="Preventivo con limiti, quota propria e DSCR prospettico (non è un’approvazione)" confirmLabel="Conferma finanziamento" cancelLabel="Chiudi"
      onConfirm={() => undefined} onCancel={onClose} returnFocusRef={returnFocusRef} confirmDisabledReason={reasons}
      summary={<div className="oe-stack">
        <label className="oe-field">Finalità<select value={purpose} onChange={(e) => { setPurpose(e.target.value); setQ(null); }}>{PURPOSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="oe-field">Prezzo dell’asset (€)<input inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setQ(null); }} /></label>
        <label className="oe-field">Importo richiesto (€)<input inputMode="decimal" value={req} onChange={(e) => { setReq(e.target.value); setQ(null); }} /></label>
        <label className="oe-field">Durata (annate)<input inputMode="numeric" value={years} onChange={(e) => { setYears(e.target.value); setQ(null); }} /></label>
        <div><Button variant="secondary" onClick={() => void preview()}>Richiedi preventivo</Button></div>
        {err ? <p className="oe-meta" role="alert">{err}</p> : null}
        {q ? <>
          <QuoteSummary state="ready" lines={[
            { label: `Tasso fisso (rating ${q.rating})`, quantity: q.rate === null ? 'non definito' : `${formatDecimal((q.rate * 100).toFixed(2))}%`, unit: '' },
            { label: `Importo massimo (LTV ${Math.round(q.ltvMax * 100)}%)`, amount: q.ltvMaxEur },
            { label: 'Rata annua (ammortamento francese)', ...(q.installmentEur ? { amount: q.installmentEur } : { quantity: 'non calcolabile', unit: '' }) },
            ...(q.totalInterestEur ? [{ label: 'Interessi totali', amount: q.totalInterestEur }] : []),
            { label: 'Quota propria da liquidità', amount: q.ownShareEur },
            { label: 'Margine del cap complessivo', amount: q.capHeadroomEur }]} />
          <DataTable caption="Verifiche" rowId={(c) => c.key} rows={q.checks} columns={[
            { key: 'l', header: 'Verifica', render: (c) => c.label },
            { key: 'o', header: 'Esito', render: (c) => <StatusLabel state={c.ok === null ? 'locked' : c.ok ? 'completed' : 'failed'} label={c.ok === null ? 'Non valutabile' : c.ok ? 'Superata' : 'Non superata'} /> },
            { key: 'd', header: 'Dettaglio', render: (c) => c.detail }]} />
          {q.classificationProposal ? <Banner tone="info">{q.classificationProposal.note}</Banner> : null}
          {q.plan.length ? <DataTable caption="Simulazione del piano (rata per annata)" rowId={(r) => String(r.n)} rows={q.plan} columns={[
            { key: 'n', header: 'Annata', render: (r) => r.n }, { key: 'r', header: 'Rata', align: 'right', render: (r) => <Money value={r.installmentEur} /> },
            { key: 'i', header: 'Interessi', align: 'right', render: (r) => <Money value={r.interestEur} /> }, { key: 'c', header: 'Capitale', align: 'right', render: (r) => <Money value={r.principalEur} /> },
            { key: 'o', header: 'Residuo', align: 'right', render: (r) => <Money value={r.outstandingEur} /> }]} /> : null}
          {q.blocks.map((b) => <LockedAction key={b.code} label="Conferma del finanziamento" kind="parameter" reason={b.reason} />)}
        </> : null}
        <Card title="Fido revolving operativo">
          {!rv.data ? <LoadingState label="Carico i termini del fido" /> : <>
            <p className="oe-meta">Quota del patrimonio prudenziale <Money value={rv.data.equityTermEur} /> · {rv.data.revenueBasis === 'startup' ? 'limite startup' : `quota del fatturato medio (${rv.data.annateUsed} annate)`} <Money value={rv.data.revenueTermEur} /> · margine del cap <Money value={rv.data.capTermEur} /> · {rv.data.dscrTermEur ? <>limite DSCR <Money value={rv.data.dscrTermEur} /></> : 'limite DSCR non calcolabile (nessuna annata chiusa)'}</p>
            <p className="oe-meta">Fido non superiore a <Money value={rv.data.upperBoundEur} /> (tasso {rv.data.rate === null ? '—' : `${formatDecimal((rv.data.rate * 100).toFixed(2))}%`}); non concedibile: costi operativi ammessi al draw e soglia di saturazione non definiti (MIG-DISC-31).</p>
            {rv.data.blocks.map((b) => <LockedAction key={b.code} label="Conferma del fido" kind="parameter" reason={b.reason} />)}
          </>}
        </Card>
      </div>} />
  );
}

// ------------------------------------------------------------------------------------------------ OE-031
interface Statements {
  seasonNo: number; status: 'closed' | 'current'; asOf: string; baseline: 'closing' | 'inception' | 'cumulative_missing_history';
  seasons: Array<{ seasonNo: number; status: string; closed: boolean }>;
  balanceSheet: { assets: Record<string, string>; liabilities: Record<string, string>; equity: Record<string, string>; balanced: boolean; difference: string };
  incomeStatement: Record<string, string> & { lines: Array<{ code: string; name: string; amount: string }> };
  cashFlow: { rows: Array<{ category: string; label: string; amount: string }>; operating: string; investing: string; financing: string; netChange: string; opening: string; closing: string; reconciled: boolean };
  indicators: { economic: Ind[]; financial: Ind[] }; availableCashBasis: string; closingChecks: { ok: boolean; checks: Array<{ key: string; label: string; ok: boolean; detail: string }> } | null; taxNote: string;
}
interface Ind { key: string; label: string; value: string | null; unit: 'eur' | 'ratio' | 'pct'; formula: string; reason?: string }
interface Ledger { total: number; limit: number; offset: number; entries: Array<{ id: string; effectiveAt: string; description: string; amountEur: string }> }
interface Entry { id: string; effectiveAt: string; description: string; eventId: string; lines: Array<{ code: string; name: string; debitEur: string; creditEur: string }> }
interface Recon { ok: boolean; checks: Array<{ key: string; label: string; ok: boolean; detail: string }> }
const ACCOUNTS: Array<[string, string]> = [['', 'Tutti i conti'], ['1000', '1000 Liquidità'], ['1100', '1100 Crediti clienti'], ['1110', '1110 Incassi retail'], ['1200', '1200 Materie prime'], ['1220', '1220 Prodotti finiti'],
  ['1500', '1500 Terreni'], ['1520', '1520 Edifici'], ['1530', '1530 Macchinari'], ['1590', '1590 Fondi ammortamento'], ['2000', '2000 Debiti fornitori'], ['2100', '2100 Debiti finanziari'], ['2200', '2200 Debiti tributari'], ['2300', '2300 Commissioni da regolare'], ['3000', '3000 Capitale'],
  ['4200', '4200 Ricavi prodotti finiti'], ['4950', '4950 Plusvalenze'], ['5000', '5000 Costo del venduto'], ['5100', '5100 Costi operativi'], ['5450', '5450 Commissioni'], ['5600', '5600 Ammortamenti'], ['5750', '5750 Oneri finanziari'], ['5900', '5900 Imposte'], ['5950', '5950 Minusvalenze']];
const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className="oe-row" style={{ justifyContent: 'space-between' }}>{strong ? <strong>{label}</strong> : <span>{label}</span>}<span>{strong ? <strong><Money value={value} /></strong> : <Money value={value} />}</span></div>
);
/** Importo esposto in sottrazione; lo zero resta zero. */
const neg = (v: string | undefined) => (v === undefined || Number(v) === 0 ? v ?? '0.00' : `-${v}`);
const indValue = (i: Ind) => (i.value === null ? <span title={i.reason}>n.d.</span> : i.unit === 'eur' ? <Money value={i.value} /> : i.unit === 'pct' ? `${formatDecimal(i.value)}%` : formatDecimal(i.value));
export function BalancePage() {
  const { search, navigate, path } = useRouter();
  const sp = new URLSearchParams(search);
  const season = sp.get('annata') ?? 'current'; const account = sp.get('conto') ?? ''; const page = Number(sp.get('pagina') ?? '0'); const sel = sp.get('movimento');
  const set = (k: string, val: string | null) => { const n = new URLSearchParams(search); if (val === null || val === '') n.delete(k); else n.set(k, val); if (k !== 'movimento' && k !== 'pagina') n.delete('pagina'); navigate(`${path}?${n.toString()}`, { replace: true }); };
  const st = useApi<Statements>(`/finance/statements?season=${season}`);
  const led = useApi<Ledger>(`/finance/ledger?limit=25&offset=${page * 25}${account ? `&account=${account}` : ''}`);
  const ent = useApi<Entry>(sel ? `/finance/ledger/${sel}` : null);
  const rec = useApi<Recon>('/finance/reconciliation');
  if (st.error && !st.data) return <ErrorState message={st.error.message} onRetry={st.reload} />;
  if (!st.data) return <LoadingState label="Caricamento del bilancio" />;
  const s = st.data; const a = s.balanceSheet.assets; const l = s.balanceSheet.liabilities; const e = s.balanceSheet.equity; const is = s.incomeStatement;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Bilancio aziendale</h1><p className="oe-meta">Annata {s.seasonNo} · {s.status === 'closed' ? `chiusa (istantanea al ${formatDateTimeUtc(s.asOf)})` : `in corso al ${formatDateTimeUtc(s.asOf)}`}</p></div><Link to="/finanza">Torna alla finanza</Link></div>
      <FilterBar resultCount={led.data?.total ?? 0} scopeLabel="Movimenti" onReset={() => navigate(path, { replace: true })} onChange={(id, val) => set(id === 'season' ? 'annata' : 'conto', val)} filters={[
        { id: 'season', label: 'Periodo', value: season, options: [{ value: 'current', label: 'Annata in corso' }, ...s.seasons.filter((x) => x.closed).map((x) => ({ value: String(x.seasonNo), label: `Annata ${x.seasonNo} (chiusa)` }))] },
        { id: 'account', label: 'Conto', value: account, options: ACCOUNTS.map(([v, lab]) => ({ value: v, label: lab })) }]} />
      {s.baseline === 'cumulative_missing_history' ? <Banner tone="warning">Annate precedenti chiuse prima della contabilità d’annata: il conto economico e i flussi sono cumulati dall’avvio dell’azienda.</Banner> : null}
      <div className="oe-grid oe-grid--2"><Card title="Composizione dell’attivo"><FinanceBars items={[{label:'Liquidità',value:a.liquidity},{label:'Crediti',value:a.receivables},{label:'Scorte e colture',value:a.inventory},{label:'Depositi',value:a.deposits},{label:'Immobilizzazioni lorde',value:a.fixedGross},{label:'Fondi ammortamento',value:neg(a.accumulatedDepreciation)},{label:'Altre attività',value:a.other}]}/><small>Valori contabili, non stime di mercato. Barre su scala comune.</small></Card><Card title="Risultato economico del periodo"><FinanceBars items={[{label:'Ricavi operativi',value:is.operatingRevenue},{label:'Margine lordo',value:is.grossMargin},{label:'EBITDA',value:is.ebitda},{label:'EBIT',value:is.ebit},{label:'Risultato netto',value:is.netResult}]}/><small>Annata selezionata; valori cumulati se manca lo storico iniziale.</small></Card></div>
      {!s.balanceSheet.balanced ? <Banner tone="danger">Stato patrimoniale non in quadratura: differenza <Money value={s.balanceSheet.difference} />.</Banner> : null}
      <div className="oe-grid oe-grid--2">
        <Card title="Stato patrimoniale — attivo">
          <Row label="Liquidità" value={a.liquidity!} /><Row label="Crediti (clienti e retail)" value={a.receivables!} /><Row label="Scorte e colture in corso" value={a.inventory!} />
          <Row label="Depositi cauzionali" value={a.deposits!} /><Row label="Immobilizzazioni al costo" value={a.fixedGross!} /><Row label="Fondi ammortamento" value={neg(a.accumulatedDepreciation)} />
          {Number(a.other) !== 0 ? <Row label="Altre attività" value={a.other!} /> : null}<Row label="Totale attivo" value={a.total!} strong />
        </Card>
        <Card title="Passività e patrimonio netto">
          <Row label="Debiti verso fornitori" value={l.tradePayables!} /><Row label="Debiti finanziari" value={l.financialDebt!} /><Row label="Debiti tributari" value={l.taxPayables!} /><Row label="Commissioni di canale da regolare" value={l.commissionPayables!} />
          {Number(l.other) !== 0 ? <Row label="Altre passività" value={l.other!} /> : null}<Row label="Totale passività" value={l.total!} strong />
          <Row label="Capitale" value={e.capital!} /><Row label="Utili portati a nuovo" value={e.retainedEarnings!} /><Row label="Risultato cumulato" value={e.cumulativeResult!} /><Row label="Patrimonio netto" value={e.total!} strong />
        </Card>
      </div>
      <div className="oe-grid oe-grid--2">
        <Card title={`Conto economico — annata ${s.seasonNo}`}>
          <Row label="Ricavi operativi" value={is.operatingRevenue!} /><Row label="Costo del venduto" value={neg(is.cogs)} /><Row label="Margine lordo" value={is.grossMargin!} strong />
          <Row label="Costi operativi (di cui commissioni di canale)" value={neg(is.operatingCosts)} /><p className="oe-meta">Commissioni commerciali (5450): <Money value={is.commissions!} /></p>
          {Number(is.grants) !== 0 ? <Row label="Premi e donazioni" value={is.grants!} /> : null}<Row label="EBITDA" value={is.ebitda!} strong />
          <Row label="Ammortamenti" value={neg(is.depreciation)} /><Row label="Plusvalenze" value={is.disposalGains!} /><Row label="Minusvalenze" value={neg(is.disposalLosses)} /><Row label="EBIT" value={is.ebit!} strong />
          <Row label="Oneri finanziari" value={neg(is.financialCharges)} /><Row label="Risultato ante imposte" value={is.preTax!} strong />
          <Row label="Imposte" value={neg(is.taxes)} /><Row label="Risultato netto" value={is.netResult!} strong />
          <p className="oe-meta">Imposte per competenza alla chiusura dell’annata (25%, perdite riportabili 5 annate, pagamento entro 24 h).</p>
        </Card>
        <Card title="Rendiconto finanziario (metodo diretto)">
          <Row label="Cassa iniziale" value={s.cashFlow.opening} />
          {s.cashFlow.rows.map((r) => <Row key={r.category} label={r.label} value={r.amount} />)}
          <Row label="Flusso operativo" value={s.cashFlow.operating} strong /><Row label="Variazione di cassa" value={s.cashFlow.netChange} strong /><Row label="Cassa finale" value={s.cashFlow.closing} strong />
          <StatusLabel state={s.cashFlow.reconciled ? 'completed' : 'failed'} label={s.cashFlow.reconciled ? 'Cassa riconciliata' : 'Cassa non riconciliata'} />
        </Card>
      </div>
      <NrvCard />
      <Card title="Indicatori economici e finanziari"><div className="oe-trade-grid">{[...s.indicators.economic,...s.indicators.financial].map(i=><article className="oe-trade-card" key={i.key}><h3>{i.label}</h3><strong className="oe-trade-price">{indValue(i)}</strong><small>{i.value===null?i.reason??'Non disponibile':i.formula}</small></article>)}</div><details><summary>Definizioni e tabella tecnica</summary>
        <DataTable caption="Indicatori" rowId={(i) => i.key} rows={[...s.indicators.economic, ...s.indicators.financial]} columns={[
          { key: 'l', header: 'Indicatore', render: (i) => i.label }, { key: 'v', header: 'Valore', align: 'right', render: indValue }, { key: 'f', header: 'Definizione', render: (i) => i.formula }]} />
        </details><p className="oe-meta">Indicatori contabili senza giudizio; il rating usa la propria formula (P0-21, Finanza). Liquidità disponibile: {s.availableCashBasis}.</p>
      </Card>
      <Card title="Storico contabile">
        {led.error && !led.data ? <ErrorState message={led.error.message} onRetry={led.reload} /> : !led.data ? <LoadingState label="Carico i movimenti" /> : led.data.total === 0 ? <EmptyState title="Nessun movimento" message="Nessuna registrazione per il filtro scelto." /> : <>
          <DataTable caption="Movimenti" rowId={(r) => r.id} rows={led.data.entries} selectedId={sel} onSelect={(id) => set('movimento', id)} columns={[
            { key: 'd', header: 'Data contabile', render: (r) => formatDateTimeUtc(r.effectiveAt) }, { key: 't', header: 'Descrizione', render: (r) => r.description },
            { key: 'a', header: 'Importo', align: 'right', render: (r) => <Money value={r.amountEur} /> },
            { key: 'o', header: '', render: (r) => <Button variant="secondary" onClick={() => set('movimento', r.id)}>Apri movimento</Button> }]} />
          <div className="oe-row"><Button variant="secondary" {...(page === 0 ? { disabledReason: 'Prima pagina' } : {})} onClick={() => set('pagina', String(page - 1))}>Precedenti</Button>
            <span className="oe-meta">{led.data.offset + 1}–{led.data.offset + led.data.entries.length} di {led.data.total}</span>
            <Button variant="secondary" {...(led.data.offset + led.data.entries.length >= led.data.total ? { disabledReason: 'Ultima pagina' } : {})} onClick={() => set('pagina', String(page + 1))}>Successivi</Button></div>
        </>}
        {sel && ent.data ? <Card title={`Movimento del ${formatDateTimeUtc(ent.data.effectiveAt)}`}>
          <p>{ent.data.description}</p>
          <DataTable caption="Righe del movimento" rowId={(r) => r.code + r.debitEur + r.creditEur} rows={ent.data.lines} columns={[
            { key: 'c', header: 'Conto', render: (r) => `${r.code} ${r.name}` }, { key: 'd', header: 'Dare', align: 'right', render: (r) => (Number(r.debitEur) ? <Money value={r.debitEur} /> : '') },
            { key: 'a', header: 'Avere', align: 'right', render: (r) => (Number(r.creditEur) ? <Money value={r.creditEur} /> : '') }]} />
          <Button variant="secondary" onClick={() => set('movimento', null)}>Chiudi movimento</Button>
        </Card> : null}
      </Card>
      <TaxCard />
      <Card title="Riconciliazione del ledger">
        {!rec.data ? <LoadingState label="Verifico le quadrature" /> : <DataTable caption="Controlli" rowId={(c) => c.key} rows={rec.data.checks} columns={[
          { key: 'l', header: 'Controllo', render: (c) => c.label }, { key: 'o', header: 'Esito', render: (c) => <StatusLabel state={c.ok ? 'completed' : 'failed'} label={c.ok ? 'Quadra' : 'Non quadra'} /> },
          { key: 'd', header: 'Dettaglio', render: (c) => c.detail }]} />}
        {s.closingChecks ? <p className="oe-meta">Quadrature alla chiusura dell’annata {s.seasonNo}: {s.closingChecks.ok ? 'tutte superate' : 'con anomalie registrate'}.</p> : null}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-089
interface Forecast { asOf: string; horizonH: number; horizonAt: string; bookEur: string; reservedEur: string; openingEur: string; closingEur: string; minimumEur: string; minimumAt: string | null; firstShortfallAt: string | null;
  inEur: string; outEur: string; revolving: { grantedEur: string; usedEur: string; availableEur: string; saturation: number | null; status: string; reason: string }; retailCollectibleEur: string;
  timeline: Array<{ at: string; kind: string; label: string; amountEur: string; direction: 'in' | 'out'; balanceEur: string }>; excluded: string[] }
export function ForecastPage() {
  const v = useApi<Forecast>('/finance/forecast');
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Calcolo la previsione di liquidità" />;
  const f = v.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Previsione liquidità e fido</h1><p className="oe-meta">Prossime {f.horizonH} h (fino al {formatDateTimeUtc(f.horizonAt)}) · solo flussi contrattuali con data certa</p></div><Link to="/finanza">Torna alla finanza</Link></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Cassa disponibile iniziale" value={av(<Money value={f.openingEur} />)} scope={`Contabile ${formatDecimal(f.bookEur, 2)} € − prenotata ${formatDecimal(f.reservedEur, 2)} €`} />
        <KPI label="Entrate contrattuali" value={av(<Money value={f.inEur} />)} scope="Crediti verso clienti (netti)" />
        <KPI label="Uscite contrattuali" value={av(<Money value={f.outEur} />)} scope="Debiti, rate, imposte, canoni" />
        <KPI label="Minimo previsto" value={av(<Money value={f.minimumEur} />)} scope={f.minimumAt ? formatDateTimeUtc(f.minimumAt) : 'Nessun calo'} />
      </div>
      {f.firstShortfallAt ? <Banner tone="danger">Scopertura prevista dal {formatDateTimeUtc(f.firstShortfallAt)}: la liquidità propria non copre le uscite contrattuali.{Number(f.revolving.availableEur) > 0 ? '' : ' Nessun fido disponibile.'}</Banner> : null}
      <Card title="Fido">
        <p>Concesso <Money value={f.revolving.grantedEur} /> · utilizzato <Money value={f.revolving.usedEur} /> · disponibile <Money value={f.revolving.availableEur} /> · saturazione {f.revolving.saturation === null ? 'n.d.' : `${formatDecimal((f.revolving.saturation * 100).toFixed(1))}%`}</p>
        <LockedAction label="Richiesta di fido" kind="parameter" reason={f.revolving.reason} />
      </Card>
      <Card title="Saldo previsto dopo ogni movimento"><FinanceBars items={[{label:'Saldo iniziale',value:f.openingEur},...f.timeline.map((r,i)=>({label:`${i+1}. ${formatDateTimeUtc(r.at)} · ${r.label}`,value:r.balanceEur})),{label:'Saldo finale previsto',value:f.closingEur}]}/><small>Solo flussi contrattuali del server; non una previsione di vendite future.</small></Card>
      <Card title="Flussi contrattuali">
        {f.timeline.length === 0 ? <EmptyState title="Nessun flusso nella finestra" message="Nessun credito, debito, rata o imposta con scadenza nelle prossime ore." /> :
          <DataTable caption="Flussi" rowId={(r) => r.at + r.label + r.amountEur} rows={f.timeline} columns={[
            { key: 'd', header: 'Data', render: (r) => formatDateTimeUtc(r.at) }, { key: 'l', header: 'Flusso', render: (r) => r.label },
            { key: 'a', header: 'Importo', align: 'right', render: (r) => <span>{r.direction === 'in' ? '+' : '−'}<Money value={r.amountEur} /></span> },
            { key: 'b', header: 'Saldo previsto', align: 'right', render: (r) => <Money value={r.balanceEur} /> }]} />}
        <p className="oe-meta">Incassi retail da riscuotere su richiesta (non conteggiati): <Money value={f.retailCollectibleEur} />. Esclusi: {f.excluded.join('; ')}.</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ OE-088
interface LoanDetailV { id: string; product: string; purpose: string; principalEur: string; rate: number; annate: number; installmentEur: string; outstandingEur: string; disbursedAt: string; status: string; closedAt: string | null; collateral: { kind: string; assetRef: string; valueEur: string; ltv: number; financeableEur: string; status: string } | null;
  installments: Array<{ n: number; dueAt: string; principalEur: string; interestEur: string; installmentEur: string; plannedOutstandingEur: string; status: string; paidAt: string | null }>;
  early: { outstandingEur: string; accruedInterestEur: string; overdueEur: string; feeEur: string; totalEur: string; note: string } | null }
const PRODUCT: Record<string, string> = { realestate: 'Mutuo immobiliare', equipment: 'Finanziamento strumentale', restructuring: 'Piano di rientro' };
const purposeLabel = (k: string) => (k === 'restructuring' ? 'Rate scadute ristrutturate' : PURPOSES.find(([x]) => x === k)?.[1] ?? k);
const INST: Record<string, [string, 'completed' | 'committed' | 'failed' | 'unavailable']> = { paid: ['Pagata', 'completed'], scheduled: ['Programmata', 'committed'], overdue: ['Scaduta', 'failed'], cancelled: ['Estinta', 'unavailable'], restructured: ['Nel piano di rientro', 'unavailable'] };
export function LoanPage() {
  const { path } = useRouter();
  const id = path.split('/').filter(Boolean).at(-1) ?? '';
  const v = useApi<LoanDetailV>(`/finance/loans/${id}`);
  const { refresh } = useSession();
  const [open, setOpen] = useState(false); const ref = useRef<HTMLButtonElement>(null); const keys = useRef(new Map<string, string>());
  const [msg, setMsg] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  async function act(k: string, url: string, ok: string) {
    const key = keys.current.get(k) ?? `loan-${crypto.randomUUID()}`; keys.current.set(k, key);
    try { await post(url, {}, { 'Idempotency-Key': key }); keys.current.delete(k); setMsg({ tone: 'info', text: ok }); v.reload(); await refresh(); }
    catch (e) { setMsg({ tone: 'warning', text: msgOf(e, 'Operazione non riuscita') }); }
  }
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Carico il piano del finanziamento" />;
  const l = v.data;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>{PRODUCT[l.product] ?? l.product}</h1><p className="oe-meta">Finalità {purposeLabel(l.purpose)} · erogato al fornitore il {formatDateTimeUtc(l.disbursedAt)} · {l.status === 'active' ? 'in corso' : 'estinto'}</p></div><Link to="/finanza">Torna alla finanza</Link></div>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Capitale" value={av(<Money value={l.principalEur} />)} scope={`${l.annate} annate`} />
        <KPI label="Tasso fisso" value={av(`${formatDecimal((l.rate * 100).toFixed(2))}%`)} scope="Contrattuale" />
        <KPI label="Rata per annata" value={av(<Money value={l.installmentEur} />)} scope="Ammortamento francese" />
        <KPI label="Capitale residuo" value={av(<Money value={l.outstandingEur} />)} scope="Conto 2100" />
      </div>
      {l.collateral ? <p className="oe-meta">Garanzia: {COLLATERAL[l.collateral.kind] ?? l.collateral.kind}, valore {formatDecimal(l.collateral.valueEur, 2)} € × LTV {Math.round(l.collateral.ltv * 100)}% = finanziabile {formatDecimal(l.collateral.financeableEur, 2)} € · {l.collateral.status === 'active' ? 'attiva' : 'liberata'}. Il bene non si cede finché il finanziamento non è estinto.</p> : null}
      <Card title="Piano di ammortamento">
        <DataTable caption="Rate" rowId={(r) => String(r.n)} rows={l.installments} columns={[
          { key: 'n', header: 'Rata', render: (r) => `${r.n}/${l.annate}` }, { key: 'd', header: 'Scadenza', render: (r) => formatDateTimeUtc(r.dueAt) },
          { key: 'q', header: 'Quota capitale', align: 'right', render: (r) => <Money value={r.principalEur} /> }, { key: 'i', header: 'Interessi', align: 'right', render: (r) => <Money value={r.interestEur} /> },
          { key: 't', header: 'Rata', align: 'right', render: (r) => <Money value={r.installmentEur} /> }, { key: 'o', header: 'Residuo da piano', align: 'right', render: (r) => <Money value={r.plannedOutstandingEur} /> },
          { key: 's', header: 'Stato', render: (r) => <StatusLabel state={INST[r.status]?.[1] ?? 'committed'} label={INST[r.status]?.[0] ?? r.status} /> },
          { key: 'x', header: '', render: (r) => (r.status === 'overdue' ? <Button variant="secondary" onClick={() => void act(`inst-${r.n}`, `/finance/loans/${l.id}/installments/${r.n}/pay`, `Rata ${r.n} pagata.`)}>Paga rata</Button> : null) }]} />
      </Card>
      {l.early ? <Card title="Rimborso anticipato">
        <QuoteSummary state="ready" lines={[{ label: 'Capitale residuo', amount: l.early.outstandingEur }, { label: 'Interessi maturati pro rata', amount: l.early.accruedInterestEur }, { label: 'Interessi delle rate scadute (capitale già nel residuo)', amount: l.early.overdueEur }, { label: 'Penale', amount: l.early.feeEur }, { label: 'Totale', amount: l.early.totalEur }]} />
        <p className="oe-meta">{l.early.note}</p>
        <Button ref={ref} variant="secondary" onClick={() => setOpen(true)}>Rimborsa in anticipo</Button>
      </Card> : null}
      {open && l.early ? <ConfirmDialog open title="Rimborso anticipato" object={`Estinzione del finanziamento: ${formatDecimal(l.early.totalEur, 2)} € dalla liquidità propria`} confirmLabel="Conferma rimborso" cancelLabel="Annulla"
        returnFocusRef={ref} onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); void act('early', `/finance/loans/${l.id}/early-repayment`, 'Finanziamento estinto.'); }}
        summary={<p>Il preventivo è ricalcolato dal server alla conferma; le rate future vengono annullate.</p>} /> : null}
    </div>
  );
}

interface TaxV { rate: number; lossCarryAnnate: number; paymentH: number; regime: { firstSeason: number } | null; carryForwardEur: string;
  assessments: Array<{ seasonNo: number; preTaxEur: string; lossesUsedEur: string; taxableEur: string; taxEur: string; lossEur: string; lossRemainingEur: string; dueAt: string | null; status: string; paidAt: string | null }> }
const TAX: Record<string, [string, 'completed' | 'committed' | 'failed' | 'locked']> = { none: ['Nessuna imposta', 'completed'], due: ['Da pagare', 'committed'], paid: ['Pagata', 'completed'], overdue: ['Scaduta', 'failed'], baseline_missing: ['Base non disponibile', 'locked'] };
function TaxCard() {
  const v = useApi<TaxV>('/finance/taxes');
  const { refresh } = useSession(); const keys = useRef(new Map<string, string>()); const [msg, setMsg] = useState<string | null>(null);
  async function pay(season: number) {
    const k = keys.current.get(String(season)) ?? `tax-${crypto.randomUUID()}`; keys.current.set(String(season), k);
    try { await post(`/finance/taxes/${season}/pay`, {}, { 'Idempotency-Key': k }); setMsg(`Imposte dell’annata ${season} pagate.`); v.reload(); await refresh(); } catch (e) { setMsg(msgOf(e, 'Pagamento non riuscito')); }
  }
  if (!v.data) return <Card title="Fiscalità"><LoadingState label="Carico le imposte" /></Card>;
  const t = v.data;
  return (
    <Card title="Fiscalità">
      <p className="oe-meta">Aliquota {formatDecimal((t.rate * 100).toFixed(0))}% sull’imponibile positivo · perdite riportabili {t.lossCarryAnnate} annate (residuo <Money value={t.carryForwardEur} />) · pagamento entro {t.paymentH} h · nessuna IVA{t.regime ? ` · regime dall’annata ${t.regime.firstSeason}` : ''}</p>
      {msg ? <p role="status" className="oe-meta">{msg}</p> : null}
      {t.assessments.length === 0 ? <EmptyState title="Nessuna annata tassata" message="Le imposte sono calcolate alla chiusura di ogni annata del regime fiscale." /> :
        <DataTable caption="Imposte per annata" rowId={(r) => String(r.seasonNo)} rows={t.assessments} columns={[
          { key: 's', header: 'Annata', render: (r) => r.seasonNo }, { key: 'p', header: 'Ante imposte', align: 'right', render: (r) => <Money value={r.preTaxEur} /> },
          { key: 'u', header: 'Perdite usate', align: 'right', render: (r) => <Money value={r.lossesUsedEur} /> }, { key: 'i', header: 'Imponibile', align: 'right', render: (r) => <Money value={r.taxableEur} /> },
          { key: 't', header: 'Imposta', align: 'right', render: (r) => <Money value={r.taxEur} /> }, { key: 'l', header: 'Perdita riportabile', align: 'right', render: (r) => <Money value={r.lossRemainingEur} /> },
          { key: 'st', header: 'Stato', render: (r) => <StatusLabel state={TAX[r.status]?.[1] ?? 'committed'} label={TAX[r.status]?.[0] ?? r.status} /> },
          { key: 'x', header: '', render: (r) => (r.status === 'overdue' ? <Button variant="secondary" onClick={() => void pay(r.seasonNo)}>Paga imposte</Button> : null) }]} />}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ OE-090 (stato in OE-007)
interface CreditStatus { active: boolean; status: null | { state: string; arrearsEur: string; beyondGraceEur: string; restructurableEur: string; graceEndsAt: string | null; graceH: number; severeThresholdEur: string | null;
  overThreshold: boolean; overThresholdSince: string | null; severeAt: string | null; severe: boolean; severeDurationH: number; equityBaseEur: string; byKind: { installments: string; taxes: string; suppliers: string } };
  rating: { cls: string; score: number } }
interface Restructuring { eligible: boolean; reason: string | null; amountEur: string; range: [number, number]; rate: number; installmentEur?: string; totalInterestEur?: string; note?: string; items: Array<{ loanId: string; n: number; dueAt: string; principalEur: string; interestEur: string }> }
const STATE: Record<string, [string, 'committed' | 'running' | 'failed' | 'locked']> = { regolare: ['Regolare', 'committed'], tensione: ['Tensione (entro la grace)', 'running'], insolvente: ['Insolvente', 'failed'], ristrutturazione: ['Piano di rientro attivo', 'locked'] };
export function CreditStatusCard() {
  const v = useApi<CreditStatus>('/finance/credit-status');
  const [annate, setAnnate] = useState<number | null>(null); const [pv, setPv] = useState<Restructuring | null>(null); const [pvErr, setPvErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const k = useRef(`restructuring-${crypto.randomUUID()}`); const ref = useRef<HTMLButtonElement>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Stato del credito" />;
  const st = v.data.status;
  if (!v.data.active || !st) return <Card title="Stato del credito"><LockedAction label="Stati di crisi e piano di rientro" kind="parameter" reason="Snapshot del mondo anteriore alla 3.5.22.10" /></Card>;
  const [label, tone] = STATE[st.state] ?? [st.state, 'running'];
  async function preview(n: number) { setAnnate(n); setPvErr(null); try { setPv(await post<Restructuring>('/finance/restructuring/preview', { annate: n })); } catch (e) { setPv(null); setPvErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } }
  async function go() { if (!annate) return; setBusy(true); try { await post('/finance/restructuring', { annate }, { 'Idempotency-Key': k.current }); setMsg('Piano di rientro attivato: le rate scadute sono sostituite dal piano.'); setConfirm(false); v.reload(); } catch (e) { setMsg(e instanceof ApiError ? e.message : 'Attivazione non riuscita'); setConfirm(false); } finally { setBusy(false); } }
  return (
    <Card title="Stato del credito e piano di rientro">
      <p><StatusLabel state={tone} label={label} /> · arretrati <Money value={st.arrearsEur} /> (rate <Money value={st.byKind.installments} />, imposte <Money value={st.byKind.taxes} />, fornitori <Money value={st.byKind.suppliers} />)</p>
      {st.graceEndsAt ? <p className="oe-meta">Grace di {st.graceH} h reali: termina {formatDateTimeUtc(st.graceEndsAt)}. Un solo nuovo tentativo automatico a fine grace, nessuna mora.</p> : null}
      <p className="oe-meta">Insolvenza grave: arretrato oltre {st.severeThresholdEur ? <Money value={st.severeThresholdEur} /> : '— (patrimonio non positivo)'} (10% del PN contabile positivo <Money value={st.equityBaseEur} />; PN negativo è condizione distinta) per {st.severeDurationH} h. {st.severe ? 'Accertata: rating CCC, nessun nuovo credito.' : st.severeAt ? `Soglia superata: accertamento ${formatDateTimeUtc(st.severeAt)} se l’arretrato non rientra.` : 'Soglia non superata.'}</p>
      {st.state === 'insolvente' || st.state === 'ristrutturazione' || st.severe ? <Banner tone="warning">Nuovo credito bancario non disponibile in questo stato. I finanziamenti in essere conservano le loro condizioni.</Banner> : null}
      {Number(st.restructurableEur) > 0 ? <div className="oe-stack">
        <p>Rate bancarie scadute oltre la grace: <Money value={st.restructurableEur} /> — piano di rientro attivabile.</p>
        <label>Durata del piano <select value={annate ?? ''} onChange={(e) => void preview(Number(e.target.value))}>
          <option value="" disabled>scegli</option>{Array.from({ length: 9 }, (_, i) => i + 4).map((n) => <option key={n} value={n}>{n} annate</option>)}</select></label>
        {pvErr ? <Banner tone="warning">{pvErr}</Banner> : null}
        {pv?.eligible ? <><QuoteSummary state="ready" lines={[{ label: 'Importo del piano (capitale e interessi scaduti)', amount: pv.amountEur }, { label: `Tasso fisso ${(pv.rate * 100).toFixed(2)}%`, amount: null }, { label: 'Rata annua', amount: pv.installmentEur ?? null }, { label: 'Interessi del piano', amount: pv.totalInterestEur ?? null }]} warnings={pv.note ? [pv.note] : []} />
          <div><Button ref={ref} onClick={() => setConfirm(true)}>Attiva il piano di rientro</Button></div></> : pv ? <p className="oe-meta">{pv.reason}</p> : null}
      </div> : null}
      {msg ? <Banner tone="info">{msg}</Banner> : null}
      <ConfirmDialog open={confirm} title="Attivare il piano di rientro?" object={annate ? `${annate} annate` : undefined} summary={pv ? <p>Le rate scadute (<Money value={pv.amountEur} />) sono sostituite da {annate} rate annue: nessuna nuova liquidità, nessun nuovo credito fino alla chiusura del piano.</p> : null}
        confirmLabel="Attiva" submitting={busy} onConfirm={() => void go()} onCancel={() => setConfirm(false)} returnFocusRef={ref} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B06: svalutazioni DEC-248-NRV
interface Nrv { adjustments: Array<{ id: string; lotId: string; season: number; kind: string; kindLabel: string; bookBeforeEur: string; nrvEur: string; amountEur: string; basis: { route?: string; quality?: number; qualityFactor?: number }; at: string;
  lot: { product: string; category: string; cultivar: string | null; quantityNow: number; unit: string; bookValueNowEur: string; costOriginalEur: string | null; status: string } }>; totals: { writedownsEur: string; writebacksEur: string; account: string }; notes: string[] }
const PRODUCT_IT: Record<string, string> = { FRESH_OLIVES: 'Olive fresche', OIL: 'Olio', TABLE_OLIVES: 'Olive da mensa' };
/** Svalutazioni e ripristini al valore netto di realizzo per lotto (sola lettura): base, valore prima e dopo, stato attuale. */
export function NrvCard() {
  const v = useApi<Nrv>('/finance/nrv-adjustments');
  if (v.error && !v.data) return <Card title="Svalutazioni delle scorte"><ErrorState message={v.error.message} onRetry={v.reload} /></Card>;
  if (!v.data) return <Card title="Svalutazioni delle scorte"><LoadingState label="Caricamento delle svalutazioni" /></Card>;
  const d = v.data;
  return (
    <Card title="Svalutazioni delle scorte (valore netto di realizzo)">
      <p className="oe-meta">Conto {d.totals.account}: svalutazioni <Money value={d.totals.writedownsEur} />, ripristini <Money value={d.totals.writebacksEur} />. {d.notes.join(' ')}</p>
      {d.adjustments.length === 0 ? <EmptyState title="Nessuna svalutazione" message="A fine annata i lotti con valore di realizzo inferiore al costo vengono rettificati qui." />
        : <DataTable caption="Rettifiche per lotto" rowId={(r) => r.id} rows={d.adjustments} columns={[
          { key: 'season', header: 'Annata', render: (r) => r.season },
          { key: 'kind', header: 'Tipo', render: (r) => r.kindLabel },
          { key: 'lot', header: 'Lotto', render: (r) => `${PRODUCT_IT[r.lot.product] ?? r.lot.product} ${r.lot.cultivar ?? ''} ${r.lot.category}`.trim() },
          { key: 'basis', header: 'Base di realizzo', render: (r) => `${r.basis.route ?? '—'}${r.basis.quality !== undefined ? `, Q${formatDecimal(Number(r.basis.quality).toFixed(1))}` : ''}` },
          { key: 'before', header: 'Valore prima', render: (r) => <Money value={r.bookBeforeEur} /> },
          { key: 'nrv', header: 'Realizzo netto', render: (r) => <Money value={r.nrvEur} /> },
          { key: 'amount', header: 'Rettifica', render: (r) => <Money value={r.kind === 'writedown' ? `-${r.amountEur}` : r.amountEur} /> },
          { key: 'now', header: 'Residuo ora', render: (r) => r.lot.quantityNow > 0 ? <>{formatDecimal(String(Math.round(r.lot.quantityNow * 100) / 100))} {r.lot.unit}, <Money value={r.lot.bookValueNowEur} /></> : 'venduto o consumato' },
        ]} />}
    </Card>
  );
}
