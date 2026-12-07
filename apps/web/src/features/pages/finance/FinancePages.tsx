import { useRef, useState } from 'react';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterBar, KPI, LoadingState, LockedAction, Money, QuoteSummary, StatusLabel } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDateTimeUtc, formatDecimal } from '../../../ui/format';
import { Link, useRouter } from '../../../routes/router';
import { ApiError, post } from '../../api';
import { useApi } from '../../session';

/**
 * M08-S01 — Finanza (OE-007), Bilancio aziendale (OE-031), Richiesta finanziamenti e fido (OE-030, dialogo).
 * Tutti i valori arrivano dal server, calcolati sui dati reali dell'azienda; il client non calcola importi.
 * Finanziamenti e fido: preventivo consultabile, conferma bloccata con il motivo del server.
 */
const msgOf = (e: unknown, d: string) => (e instanceof ApiError ? e.message : d);
const av = (v: React.ReactNode) => ({ status: 'available' as const, value: v });

// ------------------------------------------------------------------------------------------------ OE-007
interface Overview {
  asOf: string;
  liquidity: { bookEur: string; reservedEur: string; availableEur: string; reservations: Array<{ source: string; count: number; amountEur: string }> };
  equity: { bookEur: string; assetsEur: string; liabilitiesEur: string; note: string };
  receivables: { commercialGrossEur: string; commercialNetExpectedEur: string; retailToCollectEur: string; open: number };
  commercialCredit: { status: 'pending'; reason: string } | { status: 'ok' | 'blocked'; reason: string | null; ceilingEur: string; exposureEur: string; availableEur: string; payablesEur: string };
  bankCredit: { financialDebtEur: string; rating: string; ratingScore: number; ratingDynamic: boolean; ratingReason: string; globalCapEur: string; committedEur: string; capHeadroomEur: string;
    products: Array<{ key: string; label: string; status: string; reason: string }> };
  schedule: Array<{ kind: 'receivable' | 'payable'; id: string; label: string; dueAt: string | null; amountEur: string; grossEur: string; direction: 'in' | 'out'; overdue: boolean; note: string | null }>;
  forecast: { horizonH: number; horizonAt: string; inEur: string; outEur: string; note: string };
}
const SOURCE: Record<string, string> = { retail_build: 'Cantiere centro vendita', construction: 'Costruzioni', auction_bid: 'Offerte d’asta', market_order: 'Ordini di mercato' };
export function FinancePage() {
  const v = useApi<Overview>('/finance/overview');
  const [loanOpen, setLoanOpen] = useState(false); const ref = useRef<HTMLButtonElement>(null);
  if (v.error && !v.data) return <ErrorState message={v.error.message} onRetry={v.reload} />;
  if (!v.data) return <LoadingState label="Caricamento della situazione finanziaria" />;
  const d = v.data; const cc = d.commercialCredit; const bc = d.bankCredit;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>Finanza</h1><p className="oe-meta">Situazione al {formatDateTimeUtc(d.asOf)} · dati contabili dell’azienda</p></div>
        <div className="oe-row"><Link to="/finanza/bilancio">Apri bilancio</Link><Button ref={ref} variant="secondary" onClick={() => setLoanOpen(true)}>Richiedi credito</Button></div></div>
      <div className="oe-grid oe-grid--kpi">
        <KPI label="Liquidità contabile" value={av(<Money value={d.liquidity.bookEur} />)} scope="Conto 1000" />
        <KPI label="Liquidità prenotata" value={av(<Money value={d.liquidity.reservedEur} />)} scope="Impegni in corso" />
        <KPI label="Liquidità disponibile" value={av(<Money value={d.liquidity.availableEur} />)} scope="Contabile − prenotata" />
        <KPI label="Patrimonio netto contabile" value={av(<Money value={d.equity.bookEur} />)} scope="Attivo − passività" />
      </div>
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
          <p>Debito finanziario (2100): <Money value={bc.financialDebtEur} /> · rating <strong>{bc.rating}</strong> ({bc.ratingScore}) <StatusLabel state="locked" label="statico" reason={bc.ratingReason} /></p>
          <p className="oe-meta">Cap complessivo <Money value={bc.globalCapEur} /> = max(0, PN) × coefficiente del rating · impegnato <Money value={bc.committedEur} /> · margine <Money value={bc.capHeadroomEur} /></p>
          <p className="oe-meta">{bc.ratingReason}</p>
          {bc.products.map((p) => <LockedAction key={p.key} label={p.label} kind="parameter" reason={p.reason} />)}
        </Card>
      </div>
      <Card title="Crediti verso clienti">
        <p>Crediti commerciali aperti (lordo, conto 1100): <Money value={d.receivables.commercialGrossEur} /> · incasso netto atteso <Money value={d.receivables.commercialNetExpectedEur} /> · incassi retail da riscuotere (1110): <Money value={d.receivables.retailToCollectEur} /></p>
      </Card>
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
  globalCapEur: string; capHeadroomEur: string; dscrMin: number | null; checks: Array<{ key: string; label: string; ok: boolean | null; detail: string }>; blocks: Array<{ code: string; reason: string }> }
interface Revolving { rating: string; rate: number | null; equityTermEur: string; revenueTermEur: string; revenueBasis: 'startup' | 'average'; annateUsed: number; capTermEur: string; upperBoundEur: string; blocks: Array<{ code: string; reason: string }> }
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
  const reasons = q ? q.blocks.map((b) => b.reason).join(' · ') : 'Calcola prima il preventivo';
  return (
    <ConfirmDialog open title="Richiesta finanziamenti e fido" object="Preventivo con limiti e quota propria (non è un’approvazione)" confirmLabel="Conferma finanziamento" cancelLabel="Chiudi"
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
          {q.blocks.map((b) => <LockedAction key={b.code} label="Conferma del finanziamento" kind="parameter" reason={b.reason} />)}
        </> : null}
        <Card title="Fido revolving operativo">
          {!rv.data ? <LoadingState label="Carico i termini del fido" /> : <>
            <p className="oe-meta">Quota del PN <Money value={rv.data.equityTermEur} /> · {rv.data.revenueBasis === 'startup' ? 'limite startup' : `quota del fatturato medio (${rv.data.annateUsed} annate)`} <Money value={rv.data.revenueTermEur} /> · margine del cap <Money value={rv.data.capTermEur} /> · limite DSCR non calcolabile</p>
            <p className="oe-meta">Fido non superiore a <Money value={rv.data.upperBoundEur} /> (tasso {rv.data.rate === null ? '—' : `${formatDecimal((rv.data.rate * 100).toFixed(2))}%`}); non concedibile finché il limite DSCR non è definito.</p>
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
  ['1500', '1500 Terreni'], ['1520', '1520 Edifici'], ['1530', '1530 Macchinari'], ['1590', '1590 Fondi ammortamento'], ['2000', '2000 Debiti fornitori'], ['2100', '2100 Debiti finanziari'], ['3000', '3000 Capitale'],
  ['4200', '4200 Ricavi prodotti finiti'], ['4950', '4950 Plusvalenze'], ['5000', '5000 Costo del venduto'], ['5100', '5100 Costi operativi'], ['5450', '5450 Commissioni'], ['5600', '5600 Ammortamenti'], ['5950', '5950 Minusvalenze']];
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
      {!s.balanceSheet.balanced ? <Banner tone="danger">Stato patrimoniale non in quadratura: differenza <Money value={s.balanceSheet.difference} />.</Banner> : null}
      <div className="oe-grid oe-grid--2">
        <Card title="Stato patrimoniale — attivo">
          <Row label="Liquidità" value={a.liquidity!} /><Row label="Crediti (clienti e retail)" value={a.receivables!} /><Row label="Scorte e colture in corso" value={a.inventory!} />
          <Row label="Depositi cauzionali" value={a.deposits!} /><Row label="Immobilizzazioni al costo" value={a.fixedGross!} /><Row label="Fondi ammortamento" value={neg(a.accumulatedDepreciation)} />
          {Number(a.other) !== 0 ? <Row label="Altre attività" value={a.other!} /> : null}<Row label="Totale attivo" value={a.total!} strong />
        </Card>
        <Card title="Passività e patrimonio netto">
          <Row label="Debiti verso fornitori" value={l.tradePayables!} /><Row label="Debiti finanziari" value={l.financialDebt!} /><Row label="Debiti tributari" value={l.taxPayables!} />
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
          <Row label="Imposte" value={neg(is.taxes)} /><Row label="Risultato netto" value={is.netResult!} strong />
          <p className="oe-meta">{s.taxNote}</p>
        </Card>
        <Card title="Rendiconto finanziario (metodo diretto)">
          <Row label="Cassa iniziale" value={s.cashFlow.opening} />
          {s.cashFlow.rows.map((r) => <Row key={r.category} label={r.label} value={r.amount} />)}
          <Row label="Flusso operativo" value={s.cashFlow.operating} strong /><Row label="Variazione di cassa" value={s.cashFlow.netChange} strong /><Row label="Cassa finale" value={s.cashFlow.closing} strong />
          <StatusLabel state={s.cashFlow.reconciled ? 'completed' : 'failed'} label={s.cashFlow.reconciled ? 'Cassa riconciliata' : 'Cassa non riconciliata'} />
        </Card>
      </div>
      <Card title="Indicatori economici e finanziari">
        <DataTable caption="Indicatori" rowId={(i) => i.key} rows={[...s.indicators.economic, ...s.indicators.financial]} columns={[
          { key: 'l', header: 'Indicatore', render: (i) => i.label }, { key: 'v', header: 'Valore', align: 'right', render: indValue }, { key: 'f', header: 'Definizione', render: (i) => i.formula }]} />
        <p className="oe-meta">Nessuna soglia o giudizio: le soglie del rating restano da approvare (P0-21). Liquidità disponibile: {s.availableCashBasis}.</p>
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
      <Card title="Riconciliazione del ledger">
        {!rec.data ? <LoadingState label="Verifico le quadrature" /> : <DataTable caption="Controlli" rowId={(c) => c.key} rows={rec.data.checks} columns={[
          { key: 'l', header: 'Controllo', render: (c) => c.label }, { key: 'o', header: 'Esito', render: (c) => <StatusLabel state={c.ok ? 'completed' : 'failed'} label={c.ok ? 'Quadra' : 'Non quadra'} /> },
          { key: 'd', header: 'Dettaglio', render: (c) => c.detail }]} />}
        {s.closingChecks ? <p className="oe-meta">Quadrature alla chiusura dell’annata {s.seasonNo}: {s.closingChecks.ok ? 'tutte superate' : 'con anomalie registrate'}.</p> : null}
      </Card>
    </div>
  );
}
