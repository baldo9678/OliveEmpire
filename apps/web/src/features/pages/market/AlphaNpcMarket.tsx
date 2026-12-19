import { StockArt } from '../warehouse/StockArt';
import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog, DataTable, FormField, Money } from '../../../ui/components';
import { Banner, Button, Card } from '../../../ui/primitives';
import { formatDecimal } from '../../../ui/format';
import { ApiError, get, post } from '../../api';
import { WORLD_ADVANCED } from '../../session';

/**
 * M12-B01/B02 — Mercato NPC SPERIMENTALE dell'alpha (P0-12 approvato solo per la sandbox). Compare solo se il server è il
 * sandbox con il mercato attivo (`GET /alpha/npc-market`); nell'API ordinaria la rotta non esiste. Preventivo dal
 * server, conferma esplicita, commit idempotente.
 * M12-B02: vendite per gruppo di lotti omogenei (le tranche restano lotti distinti), quantità a scelta, allocazione
 * automatica dal server e esito per lotto; preventivo d'acquisto con capacità, coda, costi di lavorazione e rischi.
 */
interface Offer { maturity?:{table:"green"|"turning"|"black";oil:"early"|"optimal"|"late"}; siteId: string; districtId: string; cultivar: string; product: 'fresh_oil' | 'fresh_table'; pBaseEurKg: string; capacityKg: number; o0Kg: number | null; remainingKg: number | null; window: { from: string; to: string } | null; open: boolean }
interface Sellable { lotId: string; product: string | null; category: string; freeQty: number; unit: string; cultivar: string | null; districtId: string | null; npcOrigin: boolean; quality: number; season: number | null; method: string | null; semiProduct: string | null; producedAt: string; blocked: string | null; groupKey: string }
interface View { params: { k: number; f: number; m: number; lambda?: number; lambdaSemi?: number; scenario: string }; season: number; offers: Offer[]; sellable: Sellable[]; demand: Array<{ districtId: string; product: string; d0: number; remaining: number; unit: string; basis: string | null }>;
  liquidation?: { limitKg:number; soldKg:number; remainingKg:number; marginalFactor:number; districts:Array<{districtId:string;capKg:number;remainingKg:number;soldKg:number}> } | null;
  trades: Array<{ side: string; product: string; quantity: number; unit: string; goodsEur: string; freightEur: string; at: string; season: number }>; rules: string[] }
interface Processing { family: string; ratePerRealH: number; queueKg: number; waitRealH: number | null; windowLeftH: number; processEurPerKg: string; processEur: string; cashNeededEur: string; ownCashEur: string; operatingBudgetEur?: string; qualityLossPoints: number | null; risks: string[]; note: string }
interface BuyQuote { kg?:number;category?:string;compatibleTanks?:Array<{ord:number;freeKg:number}>;compatibleMethods?: string[] | null; maturity?: { table: "green" | "turning" | "black"; oil: "early" | "optimal" | "late" }; goodsEur: string; freightEur: string; totalEur: string; avgEurKg: string; pBaseEur: string; processing: Processing }
interface BatchLine { lotId: string; quantity: number; quality: number; ok: boolean; goodsEur?: string; avgEur?: string; error?: string }
interface BatchResult { product: string; unit: string; requested: number; sold: number; totalEur: string; lines: BatchLine[] }
interface Group { key: string; lots: Sellable[]; qty: number; qMin: number; qMax: number; head: Sellable; blocked: string | null }
const MAT={green:'Verdi',turning:'Invaiate',black:'Nere'};
const METHOD_LABELS: Record<string, string> = { DO: "Dolcificazione", SV: "Sivigliano", GR: "Greco", CA: "Californiano", SS: "Sotto sale" };
const LABEL: Record<string, string> = { fresh_oil: 'Olive da olio', fresh_table: 'Olive da mensa', bulk_oil: 'Olio sfuso', table_semi: 'Semilavorato da mensa' };
const CAL: Record<string, string> = { table_large: 'calibro grande', table_medium: 'calibro medio', table_small: 'calibro piccolo' };
const utc = (iso: string) => new Date(iso).toLocaleString('it-IT', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
const u = (unit: string) => (unit === 'l' ? 'L' : 'kg');
const fq = (x: number) => formatDecimal(x.toFixed(x < 10 ? 2 : 0));
const describe = (l: Sellable) => `${l.product ? LABEL[l.product] : l.category} ${l.cultivar ?? ''}${CAL[l.category] ? ` · ${CAL[l.category]}` : ''}${l.product === 'bulk_oil' ? ` · ${l.category}` : ''}${l.product === 'table_semi' && l.method ? ` · ${l.method} ${l.semiProduct ?? ''}` : ''}`;
type Pending = { kind: 'buy'; offer: Offer; qty: string; category: string; maturity: 'green'|'turning'|'black'|'' } | { kind: 'sell'; group: Group; qty: string };

export function AlphaNpcMarket() {
  const [v, setV] = useState<View | null>(null); const [err, setErr] = useState<string | null>(null);
  const [p, setP] = useState<Pending | null>(null); const [buyQ, setBuyQ] = useState<BuyQuote | null>(null); const [sellQ, setSellQ] = useState<BatchResult | null>(null);
  const [busy, setBusy] = useState(false); const [done, setDone] = useState<{ text: string; lines?: BatchLine[]; unit?: string } | null>(null);
  const load = () => get<View>('/alpha/npc-market').then(setV).catch(() => setV(null));
  useEffect(() => { void load(); const f = () => void load(); window.addEventListener(WORLD_ADVANCED, f); return () => window.removeEventListener(WORLD_ADVANCED, f); }, []);
  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Sellable[]>();
    for (const l of v?.sellable ?? []) m.set(l.groupKey, [...(m.get(l.groupKey) ?? []), l]);
    return [...m.entries()].map(([key, lots]) => ({ key, lots, qty: lots.reduce((s, l) => s + l.freeQty, 0), qMin: Math.min(...lots.map((l) => l.quality)), qMax: Math.max(...lots.map((l) => l.quality)), head: lots[0]!, blocked: lots.every((l) => l.blocked) ? lots[0]!.blocked : null }))
      .sort((a, b) => b.qty - a.qty);
  }, [v]);
  if (!v) return null;
  const reset = () => { setBuyQ(null); setSellQ(null); setErr(null); };
  const maxSell = (g: Group) => Math.floor(Math.min(g.lots.filter(l=>!l.blocked).reduce((a,l)=>a+l.freeQty,0),g.head.product==='table_semi' && v.liquidation ? Math.min(v.liquidation.remainingKg,v.liquidation.districts.find(d=>d.districtId===g.head.districtId)?.remainingKg??0) : g.qty)*1000)/1000;
  const sellBlocked = (g:Group) => g.blocked ?? (maxSell(g)<=0 ? 'Domanda NPC residua esaurita' : null);
  const doQuote = async (x: Pending) => {
    if(x.kind==='buy'&&x.offer.product==='fresh_table'&&!x.maturity)return;
    reset();setBusy(true);
    try {
      if (x.kind === 'buy') setBuyQ((await post<{ quote: BuyQuote }>('/alpha/npc-market/buy/quote', { siteId: x.offer.siteId, product: x.offer.product, ...(x.offer.product === 'fresh_table' ? { category: x.category, expectedMaturity:x.maturity } : {}), kg: Number(x.qty) })).quote);
      else setSellQ((await post<{ quote: BatchResult }>('/alpha/npc-market/sell-batch/quote', { groupKey: x.group.key, quantity: Number(x.qty) })).quote);
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non riuscito'); } finally {setBusy(false);}
  };
  const commit = async () => {
    if (!p || busy || (p.kind==='buy'&&(!buyQ||buyQ.kg!==Number(p.qty)||(p.offer.product==='fresh_table'&&buyQ.category!==p.category))) || (p.kind==='buy'&&p.offer.product==='fresh_table'&&(!p.maturity||buyQ?.maturity?.table!==p.maturity))) return; setBusy(true); setErr(null);
    try {
      const k = { 'idempotency-key': crypto.randomUUID() };
      if (p.kind === 'buy' && buyQ) {
        await post('/alpha/npc-market/buy', { siteId: p.offer.siteId, product: p.offer.product, ...(p.offer.product === 'fresh_table' ? { category: p.category } : {}), kg: Number(p.qty), expectedTotalEur: buyQ.totalEur, ...(buyQ.maturity ? { expectedMaturity: p.offer.product === "fresh_table" ? p.maturity : buyQ.maturity.oil } : {}) }, k);
        setDone({ text: 'Acquisto registrato: olive in coda nella sede.' });
      } else if (p.kind === 'sell' && sellQ) {
        const r = await post<BatchResult>('/alpha/npc-market/sell-batch', { groupKey: p.group.key, quantity: Number(p.qty), expectedTotalEur: sellQ.totalEur }, k);
        setDone({ text: `Vendita registrata: ${fq(r.sold)} ${u(r.unit)} su ${r.lines.filter((x) => x.ok).length} lotti, incasso ${r.totalEur} €, ritiro presso il venditore.`, lines: r.lines, unit: r.unit });
      }
      setP(null); reset(); void load(); window.dispatchEvent(new Event(WORLD_ADVANCED));
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Operazione non riuscita'); } finally { setBusy(false); }
  };
  const qty = p?.qty ?? ''; const qOk = /^\d+(\.\d+)?$/.test(qty) && Number(qty) > 0 && (p?.kind!=='sell' || Number(qty)<=maxSell(p.group)+1e-8);
  const quoted = p?.kind === 'buy' ? !!buyQ && buyQ.kg===Number(p.qty) && (p.offer.product!=='fresh_table'||buyQ.category===p.category) && (p.offer.product!=='fresh_table'||!!p.maturity&&buyQ.maturity?.table===p.maturity) : !!sellQ && sellQ.sold>0;
  return (
    <Card title="Mercato NPC sperimentale (solo alpha)">
      <Banner tone="warning" title="Regole sperimentali, fuori dal Balance ufficiale">P0-12 approvato solo per l’alpha privata: k = {v.params.k}, f = {v.params.f}, m = {v.params.m}; λ sfuso = {v.params.lambda ?? 1}, {v.liquidation ? 'semilavorati: liquidazione a quota limitata' : `λ semilavorati = ${v.params.lambdaSemi ?? 1}`} (sperimentali, non definitivi) · scenario {v.params.scenario} · annata {v.season}.</Banner>
      {v.liquidation ? <Card title="NPC · liquidazione semilavorati"><p><strong>{fq(v.liquidation.remainingKg)} kg</strong> residui su {fq(v.liquidation.limitKg)} kg per annata (tutte le sedi).</p><progress max={v.liquidation.limitKg} value={Math.min(v.liquidation.soldKg,v.liquidation.limitKg)} style={{width:'100%'}} aria-label="Quota di liquidazione utilizzata"/><p>Già venduti {fq(v.liquidation.soldKg)} kg · {v.liquidation.remainingKg>0 ? `prossimo prezzo marginale ${Math.round(v.liquidation.marginalFactor*100)}% del riferimento.` : 'quota esaurita per questa annata.'}</p><p className="oe-meta">Il prezzo medio di ogni vendita è calcolato progressivamente sulle fasce; il preventivo tiene conto anche della domanda del distretto.</p></Card> : null}
      <ul className="oe-meta">{v.rules.map((r) => <li key={r}>{r}</li>)}</ul>
      <h3>Acquista dagli NPC</h3><div className="oe-trade-grid">{v.offers.map(o=><article className="oe-trade-card" key={`${o.siteId}-${o.product}`}><StockArt product="FRESH_OLIVES"/><h3>{LABEL[o.product]} · {o.cultivar}</h3><span>{o.districtId}</span>{o.product==='fresh_table'&&o.maturity?<strong>Oggi: {MAT[o.maturity.table]}</strong>:null}<strong className="oe-trade-price">{formatDecimal(o.pBaseEurKg)} €/kg</strong><small>Prezzo base, non prezzo del preventivo</small><span>{o.o0Kg===null?`Capacità stimata ${fq(o.capacityKg)} kg`:`Riserva ${fq(o.remainingKg??0)} / ${fq(o.o0Kg)} kg`}</span><span>{o.window?`${utc(o.window.from)} – ${utc(o.window.to)}`:'Finestra non disponibile'}</span><Button variant="secondary" {...(!o.open?{disabledReason:'Fuori dalla finestra di raccolta'}:o.capacityKg<=0?{disabledReason:'Nessuna capacità compatibile'}:{})} onClick={()=>{setDone(null);reset();setP({kind:'buy',offer:o,qty:'',category:'table_large',maturity:''});}}>Calcola acquisto</Button></article>)}</div><details><summary>Confronto tecnico acquisti</summary><DataTable caption="Acquisti dagli NPC (riserva annuale dell’azienda)" rows={v.offers} rowId={(o) => `${o.siteId}-${o.product}`} emptyMessage="Nessuna sede con linee compatibili: la riserva è proporzionale alla capacità di trasformazione" columns={[
        { key: 'p', header: 'Prodotto', render: (o) => `${LABEL[o.product]} ${o.cultivar}` }, { key: 'b', header: 'Pbase €/kg', align: 'right', render: (o) => formatDecimal(o.pBaseEurKg) },
        { key: 'r', header: 'Riserva (kg)', align: 'right', render: (o) => (o.o0Kg === null ? `${formatDecimal(o.capacityKg.toFixed(0))} (stimata)` : `${formatDecimal(String(Math.round(o.remainingKg ?? 0)))} / ${formatDecimal(String(Math.round(o.o0Kg)))}`) },
        { key: 'w', header: 'Finestra di raccolta', render: (o) => (o.window ? `${utc(o.window.from)} – ${utc(o.window.to)}` : '—') },
        { key: 'a', header: '', render: (o) => <Button variant="secondary" {...(!o.open ? { disabledReason: 'Fuori dalla finestra di raccolta' } : o.capacityKg <= 0 ? { disabledReason: 'Nessuna capacità compatibile' } : {})} onClick={() => { setDone(null); reset(); setP({ kind: 'buy', offer: o, qty: '', category: 'table_large', maturity:'' }); }}>Compra</Button> }]} />
      </details><h3>Vendi agli NPC</h3><div className="oe-trade-grid">{groups.map(g=><article className="oe-trade-card" key={g.key}><StockArt product={g.head.product==='bulk_oil'?'OIL':g.head.product==='table_semi'?'TABLE_OLIVES':'FRESH_OLIVES'}/><h3>{describe(g.head)}</h3><span>{g.head.districtId??'—'} · {g.lots.length} lotti</span><strong className="oe-trade-price">{fq(g.qty)} {u(g.head.unit)} liberi</strong><span>Qualità {formatDecimal(g.qMin.toFixed(1))} – {formatDecimal(g.qMax.toFixed(1))}</span>{g.head.product==='table_semi' && v.liquidation ? <span>Vendibili agli NPC: {fq(maxSell(g))} kg</span> : null}{sellBlocked(g)?<p>{sellBlocked(g)}</p>:null}<Button variant="secondary" {...(sellBlocked(g)?{disabledReason:sellBlocked(g)!}:{})} onClick={()=>{setDone(null);reset();setP({kind:'sell',group:g,qty:String(maxSell(g))});}}>Calcola vendita</Button></article>)}</div><details><summary>Dettaglio tecnico vendite e lotti</summary><DataTable caption="Vendite agli NPC per gruppo di lotti omogenei (domanda condivisa del distretto)" rows={groups} rowId={(g) => g.key} emptyMessage="Nessun lotto di olive fresche, olio sfuso o semilavorato da mensa disponibile" columns={[
        { key: 'p', header: 'Merce', render: (g) => <details><summary>{describe(g.head)}{g.head.season ? ` · annata ${g.head.season}` : ''}</summary><ul className="oe-meta">{g.lots.map((l) => <li key={l.lotId}>{l.lotId.slice(0, 8)} · {fq(l.freeQty)} {u(l.unit)} · Q {formatDecimal(l.quality.toFixed(1))} · {utc(l.producedAt)}{l.blocked ? ` · ${l.blocked}` : ''}</li>)}</ul></details> },
        { key: 'n', header: 'Lotti', align: 'right', render: (g) => String(g.lots.length) },
        { key: 'q', header: 'Disponibile', align: 'right', render: (g) => `${fq(g.qty)} ${u(g.head.unit)}` },
        { key: 'Q', header: 'Qualità', align: 'right', render: (g) => (g.qMin === g.qMax ? formatDecimal(g.qMin.toFixed(1)) : `${formatDecimal(g.qMin.toFixed(1))}–${formatDecimal(g.qMax.toFixed(1))}`) },
        { key: 'd', header: 'Distretto', render: (g) => g.head.districtId ?? '—' },
        { key: 'a', header: '', render: (g) => <Button variant="secondary" {...(sellBlocked(g) ? { disabledReason: sellBlocked(g)! } : {})} onClick={() => { setDone(null); reset(); setP({ kind: 'sell', group: g, qty: String(maxSell(g)) }); }}>Vendi</Button> }]} />
      </details>{v.demand.length ? <p className="oe-meta">Domanda NPC dell’annata: {v.demand.map((d) => `${d.districtId} ${LABEL[d.product] ?? d.product} ${formatDecimal(String(Math.round(d.remaining)))}/${formatDecimal(String(Math.round(d.d0)))} ${u(d.unit)}${d.basis === 'industrial_liquidation_5pct' ? ' (5% fabbisogno industriale)' : d.basis === 'npc_potential' ? ' (potenziale NPC)' : ''}`).join(' · ')}</p> : null}
      {v.trades.length ? <DataTable caption="Ultimi scambi con gli NPC" rows={v.trades} rowId={(t) => `${t.at}-${t.side}-${t.quantity}-${t.goodsEur}`} columns={[
        { key: 'a', header: 'Data', render: (t) => utc(t.at) }, { key: 's', header: 'Tipo', render: (t) => (t.side === 'buy' ? 'Acquisto' : 'Vendita') }, { key: 'p', header: 'Merce', render: (t) => LABEL[t.product] ?? t.product },
        { key: 'q', header: 'Quantità', align: 'right', render: (t) => `${fq(t.quantity)} ${u(t.unit)}` }, { key: 'v', header: 'Importo', align: 'right', render: (t) => <Money value={t.goodsEur} /> }]} /> : null}
      {done ? <Banner tone="success" title={done.text}>{done.lines ? <ul className="oe-meta">{done.lines.map((x) => <li key={x.lotId}>{x.lotId.slice(0, 8)}: {x.ok ? `${fq(x.quantity)} ${u(done.unit ?? 'kg')} → ${x.goodsEur} €` : `non venduto — ${x.error}`}</li>)}</ul> : null}</Banner> : null}
      <ConfirmDialog open={!!p} title={p?.kind === 'buy' ? 'Acquisto dagli NPC (alpha)' : 'Vendita agli NPC (alpha)'} submitting={busy} confirmLabel="Conferma" confirmDisabledReason={!quoted ? 'Calcola prima il preventivo' : undefined}
        summary={<div className="oe-stack">
          {p?.kind === 'sell' ? <p className="oe-meta">{describe(p.group.head)} · {p.group.lots.length} lotti · disponibili {fq(p.group.qty)} {u(p.group.head.unit)}. Il server ripartisce la quantità fra i lotti ({p.group.head.product?.startsWith('fresh') ? 'prima la qualità corrente più bassa' : 'prima i più vecchi'}); ogni lotto resta tracciato.</p> : null}
          <FormField label={p?.kind === 'sell' && p.group.head.unit === 'l' ? 'Quantità (L)' : 'Quantità (kg)'} value={qty} inputMode="decimal" onChange={(x) => { if (p) setP({ ...p, qty: x } as Pending); reset(); }} />
          {p?.kind === 'sell' && p.group.head.product==='table_semi' && v.liquidation ? <p>Massimo vendibile al momento: <strong>{fq(maxSell(p.group))} kg</strong>. L’eccedenza resta in magazzino.</p> : null}
          {p?.kind === 'sell' ? <div><Button variant="secondary" onClick={() => { setP({ ...p, qty: String(maxSell(p.group)) }); reset(); }}>MAX vendibile</Button></div> : null}
          {p?.kind === 'buy' && p.offer.product === 'fresh_table' ? <label>Calibro <select value={p.category} onChange={(e) => { setP({ ...p, category: e.target.value }); reset(); }}><option value="table_large">grande</option><option value="table_medium">medio</option><option value="table_small">piccolo</option></select></label> : null}
          {p?.kind==='buy'&&p.offer.product==='fresh_table'?<><label className="oe-field">Maturazione richiesta<select disabled={busy} value={p.maturity} onChange={e=>{setP({...p,maturity:e.target.value as typeof p.maturity});reset();}}><option value="">Scegli maturazione</option>{Object.entries(MAT).map(([k,label])=><option key={k} value={k}>{label}{p.offer.maturity?.table===k?' · disponibile oggi':' · non disponibile oggi'}</option>)}</select></label>{p.maturity&&p.offer.maturity&&p.maturity!==p.offer.maturity.table?<Banner tone="warning">Oggi gli NPC non offrono la maturazione richiesta. Nessuna sostituzione automatica.</Banner>:null}</>:null}
          <div><Button variant="secondary" {...(qOk && !busy && (p?.kind!=='buy'||p.offer.product!=='fresh_table'||!!p.maturity) ? {} : { disabledReason: 'Indica quantità e maturazione richieste' })} onClick={() => { if (p) void doQuote(p); }}>Calcola preventivo</Button></div>
          {buyQ ? <>
            <p><strong>Maturazione:</strong> {buyQ.maturity ? (p?.kind === "buy" && p.offer.product === "fresh_table" ? ({ green: "Verdi", turning: "Invaiate", black: "Nere" }[buyQ.maturity.table]) : ({ early: "Raccolta precoce", optimal: "Raccolta ottimale", late: "Raccolta tardiva" }[buyQ.maturity.oil])) : "Non disponibile"}</p>
            {p?.kind==='buy'&&p.offer.product==='fresh_table'&&buyQ.compatibleTanks?<p><strong>Vasche parziali compatibili (tecnologia T):</strong> {buyQ.compatibleTanks.length?buyQ.compatibleTanks.map(t=>`#${t.ord}: ${fq(t.freeKg)} kg liberi`).join(' · '):'nessuna; la merce richiede una vasca vuota compatibile.'}</p>:null}
            {buyQ.compatibleMethods ? <p><strong>Metodi compatibili per cultivar e maturazione:</strong> {buyQ.compatibleMethods.length ? buyQ.compatibleMethods.map(m => METHOD_LABELS[m] ?? m).join(", ") : "Nessuno"}. Compatibilità degli impianti e tecnologia di coltivazione da verificare.</p> : null}
            <p>Merce <Money value={buyQ.goodsEur} /> + trasporto locale <Money value={buyQ.freightEur} /> = <strong><Money value={buyQ.totalEur} /></strong> (media {formatDecimal(buyQ.avgEurKg)} €/kg, Pbase {formatDecimal(buyQ.pBaseEur)})</p>
            <p className="oe-meta">Lavorazione ({buyQ.processing.family}): capacità {formatDecimal(String(Math.round(buyQ.processing.ratePerRealH)))} kg/h, coda {formatDecimal(String(Math.round(buyQ.processing.queueKg)))} kg, attesa stimata {buyQ.processing.waitRealH === null ? '—' : `${formatDecimal(buyQ.processing.waitRealH.toFixed(1))} h`} (finestra residua {formatDecimal(buyQ.processing.windowLeftH.toFixed(1))} h); costo di lavorazione stimato <Money value={buyQ.processing.processEur} /> ({formatDecimal(buyQ.processing.processEurPerKg)} €/kg); liquidità necessaria <Money value={buyQ.processing.cashNeededEur} />, cassa e fido disponibili <Money value={buyQ.processing.operatingBudgetEur??buyQ.processing.ownCashEur} />; perdita di qualità in attesa {buyQ.processing.qualityLossPoints === null ? '—' : `${formatDecimal(buyQ.processing.qualityLossPoints.toFixed(2))} punti`}. {buyQ.processing.note}.</p>
            {buyQ.processing.risks.length ? <Banner tone="warning" title="Rischi">{buyQ.processing.risks.map((r) => <div key={r}>{r}</div>)}</Banner> : null}
          </> : null}
          {sellQ ? <>
            <p>Incasso <strong><Money value={sellQ.totalEur} /></strong> per {fq(sellQ.sold)} {u(sellQ.unit)}, ritiro presso il venditore</p>
            <ul className="oe-meta">{sellQ.lines.map((x) => <li key={x.lotId}>{x.lotId.slice(0, 8)} · Q {formatDecimal(x.quality.toFixed(1))}: {x.ok ? `${fq(x.quantity)} ${u(sellQ.unit)} a ${formatDecimal(String(x.avgEur))} € → ${x.goodsEur} €` : `escluso — ${x.error}`}</li>)}</ul>
          </> : null}
          {err ? <Banner tone="danger" role="alert">{err}</Banner> : null}
        </div>}
        onCancel={() => { setP(null); reset(); }} onConfirm={() => void commit()} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ M12-B05-B DEC-256
interface BulkQuote { quote: { cultivar: string; liters: number; band: string | null; bandRange: [number, number] | null; quality: number; cls: string; maxLiters: number; districtLeftL: number; pBaseEurL: string; goodsEur: string; avgEurL: string; reserveO0L: number; reserveRemainingL: number; capacityL: number; blocked: string | null; rules: string[] } }
const BANDS: Array<[string, string]> = [['', 'Senza fascia (mondi senza N6)'], ['standard', 'Standard Q70–84 (40%)'], ['selezione', 'Selezione Q85–94 (45%)'], ['premium', 'Premium Q95–100 (15%)']];
/** Acquisto NPC di olio sfuso in IBC interi per il confezionatore (sperimentale, sandbox). */
export function NpcBulkOfferCard() {
  const [sites, setSites] = useState<Array<{ id: string; districtId: string }>>([]);
  const [site, setSite] = useState(''); const [liters, setLiters] = useState('1000'); const [band, setBand] = useState('selezione');
  const [q, setQ] = useState<BulkQuote['quote'] | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { get<{ sites: Array<{ id: string; districtId: string; status?: string }> }>('/industry/sites').then((r) => { const s = r.sites.filter((x) => (x.status ?? 'active') === 'active'); setSites(s); if (s[0]) setSite(s[0].id); }).catch(() => setSites([])); }, []);
  const quote = async () => { setErr(null); setDone(null); setQ(null); try { setQ((await post<BulkQuote>('/alpha/npc-market/buy-bulk/quote', { siteId: site, liters: Number(liters), ...(band ? { band } : {}) })).quote); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } };
  const buy = async () => {
    if (!q) return; setBusy(true); setErr(null);
    try { const r = await post<{ goodsEur: string }>('/alpha/npc-market/buy-bulk', { siteId: site, liters: Number(liters), ...(band ? { band } : {}), expectedTotalEur: q.goodsEur }, { 'Idempotency-Key': crypto.randomUUID() }); setDone(`Acquisto registrato: ${liters} L, ${r.goodsEur} €, travasati negli inox della sede.`); setQ(null); window.dispatchEvent(new Event(WORLD_ADVANCED)); }
    catch (e) { if (e instanceof ApiError && (e.details as { reason?: string; quote?: BulkQuote['quote'] } | undefined)?.reason === 'QUOTE_CHANGED') { setQ((e.details as { quote: BulkQuote['quote'] }).quote); setErr('Prezzo o disponibilità cambiati: nuovo preventivo da confermare.'); } else setErr(e instanceof ApiError ? e.message : 'Acquisto non riuscito'); } finally { setBusy(false); }
  };
  return (
    <Card title="Olio sfuso dagli NPC (IBC interi, sperimentale)">
      <p className="oe-meta">Per il confezionatore senza terreni (DEC-256, N3): limite individuale proporzionale alla capacità di confezionamento attiva, tetto del distretto condiviso consumato solo all’acquisto, curva di prezzo sugli acquisti cumulati dell’annata. Fasce N6 con qualità del lotto nota prima dell’acquisto. Merce non rivendibile agli NPC senza trasformazione.</p>
      <label className="oe-field">Sede<select aria-label="Sede sfuso" value={site} onChange={(e) => { setSite(e.target.value); setQ(null); }}>{sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>)}</select></label>
      <label className="oe-field">Fascia<select aria-label="Fascia sfuso" value={band} onChange={(e) => { setBand(e.target.value); setQ(null); }}>{BANDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="oe-field">Litri (multipli di 1.000)<input aria-label="Litri sfuso" type="number" min={1000} step={1000} value={liters} onChange={(e) => { setLiters(e.target.value); setQ(null); }} /></label>
      <div><Button variant="secondary" onClick={() => void quote()} {...(!site ? { disabledReason: 'Nessuna sede attiva' } : {})}>Calcola preventivo sfuso</Button></div>
      {err ? <Banner tone="warning">{err}</Banner> : null}
      {done ? <Banner tone="info">{done}</Banner> : null}
      {q ? <div className="oe-stack">
        <p>{q.cultivar}, {q.cls} Q{formatDecimal(q.quality.toFixed(1))}: Pbase {formatDecimal(q.pBaseEurL)} €/L, media {formatDecimal(q.avgEurL)} €/L, totale <Money value={q.goodsEur} />. {q.band ? <> Fascia {q.band} (Q{q.bandRange?.[0]}–{q.bandRange?.[1]}).</> : null} Limite individuale residuo {formatDecimal(String(Math.round(q.reserveRemainingL)))} / {formatDecimal(String(Math.round(q.reserveO0L)))} L; residuo del distretto {formatDecimal(String(q.districtLeftL))} L; acquistabile ora {formatDecimal(String(q.maxLiters))} L.</p>
        {q.blocked ? <Banner tone="warning">{q.blocked}</Banner> : null}
        <ul className="oe-meta">{q.rules.map((r) => <li key={r}>{r}</li>)}</ul>
        <Button onClick={() => void buy()} {...(q.blocked ? { disabledReason: q.blocked } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Acquista sfuso</Button>
      </div> : null}
    </Card>
  );
}

interface SemiQuote { quote: { cultivar: string; method: string; drums: number; drumNetKg: number; kg: number; quality: number; qualityFactor: number; pRefEurKg: string; pBaseEurKg: string; goodsEur: string; avgEurKg: string | null; transferEur: string; totalEur: string; reserveO0Kg: number; reserveRemainingKg: number; capacityKg: number; blocked: string | null; methods: string[]; rules: string[] } }
/** M12-B06 — DEC-256 parte B: semilavorati da mensa dagli NPC in fusti interi, travasati in vasca (preventivo, conferma, esito). */
export function NpcSemiOfferCard() {
  const [sites, setSites] = useState<Array<{ id: string; districtId: string }>>([]);
  const [site, setSite] = useState(''); const [method, setMethod] = useState('GR'); const [drums, setDrums] = useState('10');
  const [q, setQ] = useState<SemiQuote['quote'] | null>(null); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { get<{ sites: Array<{ id: string; districtId: string; status?: string }> }>('/industry/sites').then((r) => { const s = r.sites.filter((x) => (x.status ?? 'active') === 'active'); setSites(s); if (s[0]) setSite(s[0].id); }).catch(() => setSites([])); }, []);
  const body = () => ({ siteId: site, method, drums: Number(drums) });
  const quote = async () => { setErr(null); setDone(null); setQ(null); try { setQ((await post<SemiQuote>('/alpha/npc-market/buy-semi/quote', body())).quote); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Preventivo non disponibile'); } };
  const buy = async () => {
    if (!q) return; setBusy(true); setErr(null);
    try { const r = await post<{ totalEur: string }>('/alpha/npc-market/buy-semi', { ...body(), expectedTotalEur: q.totalEur }, { 'Idempotency-Key': crypto.randomUUID() }); setDone(`Acquisto registrato: ${q.kg} kg ${q.cultivar} ${q.method}, ${r.totalEur} €, travasati in vasca.`); setQ(null); window.dispatchEvent(new Event(WORLD_ADVANCED)); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Acquisto non riuscito'); } finally { setBusy(false); }
  };
  return (
    <Card title="Semilavorati da mensa dagli NPC (fusti interi, sperimentale)">
      <p className="oe-meta">Per il trasformatore senza terreni (DEC-256, N3): limite individuale proporzionale alla capacità CF attiva, tetto del distretto condiviso con fresco e sfuso consumato solo all’acquisto, qualità e prezzo noti prima dell’acquisto. Merce non rivendibile agli NPC senza trasformazione.</p>
      <label className="oe-field">Sede<select aria-label="Sede semilavorati" value={site} onChange={(e) => { setSite(e.target.value); setQ(null); }}>{sites.map((s) => <option key={s.id} value={s.id}>{s.districtId}</option>)}</select></label>
      <label className="oe-field">Metodo<select aria-label="Metodo semilavorati" value={method} onChange={(e) => { setMethod(e.target.value); setQ(null); }}>{['DO', 'SV', 'GR', 'SS'].map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
      <label className="oe-field">Fusti da 150 kg<input aria-label="Fusti semilavorati" type="number" min={1} step={1} value={drums} onChange={(e) => { setDrums(e.target.value); setQ(null); }} /></label>
      <div><Button variant="secondary" onClick={() => void quote()} {...(!site ? { disabledReason: 'Nessuna sede attiva' } : {})}>Calcola preventivo semilavorati</Button></div>
      {err ? <Banner tone="warning">{err}</Banner> : null}
      {done ? <Banner tone="info">{done}</Banner> : null}
      {q ? <div className="oe-stack">
        <p>{q.cultivar} {q.method} intere, {q.drums} fusti = {formatDecimal(String(q.kg))} kg, Q{formatDecimal(q.quality.toFixed(1))} (fattore {formatDecimal(q.qualityFactor.toFixed(3))}): P_ref {formatDecimal(q.pRefEurKg)} €/kg, media {q.avgEurKg ? formatDecimal(q.avgEurKg) : '—'} €/kg, merce <Money value={q.goodsEur} />, travaso <Money value={q.transferEur} />, totale <Money value={q.totalEur} />. Limite individuale residuo {formatDecimal(String(Math.round(q.reserveRemainingKg)))} / {formatDecimal(String(Math.round(q.reserveO0Kg)))} kg.</p>
        {q.blocked ? <Banner tone="warning">{q.blocked}</Banner> : null}
        <ul className="oe-meta">{q.rules.map((r) => <li key={r}>{r}</li>)}</ul>
        <Button onClick={() => void buy()} {...(q.blocked ? { disabledReason: q.blocked } : busy ? { disabledReason: 'Operazione in corso' } : {})}>Acquista semilavorati</Button>
      </div> : null}
    </Card>
  );
}
