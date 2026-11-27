import type { CompanyDto, WorldStateDto } from '@olive/shared';
import { Fragment, useEffect, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import { farmApi, newIdempotencyKey, type FarmCatalog, type LandCategoryDto, type LandPurchaseQuoteDto } from '../lib/api';
import { formatEuro, subtractMoney } from '../lib/format';

const TECH: Record<string, string> = { traditional: 'Tradizionale', intensive: 'Intensivo', superintensive: 'Superintensivo' };
const SIZES = ['XS', 'S', 'M', 'L', 'XL'];

/**
 * v3.5.5 §3–§5, §14: catalogo degli appezzamenti per categoria (cultivar, tecnologia, età, taglia). Ogni categoria ha un
 * contatore proprio: il prezzo sale a ogni acquisto della stessa categoria, cambiare distretto non lo azzera. Si compra
 * solo dove un distretto ha davvero gli ettari NPC; il server conferma il preventivo entro la scadenza.
 */
export function LandCatalog({ company, catalog, onChanged }: { company: CompanyDto; world: WorldStateDto; catalog: FarmCatalog | null; onChanged: () => void }) {
  const [cultivar, setCultivar] = useState('');
  const [tech, setTech] = useState('');
  const [size, setSize] = useState('M');
  const [rows, setRows] = useState<LandCategoryDto[] | null>(null);
  const [district, setDistrict] = useState<Record<string, string>>({});
  const [units, setUnits] = useState(1);
  const [quote, setQuote] = useState<LandPurchaseQuoteDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const load = () => farmApi.landMarket({ cultivar, tech, size }).then((r) => setRows(r.categories)).catch((e) => setError(errorText(e, 'Catalogo non disponibile.')));
  useEffect(() => { setError(null); void load(); }, [cultivar, tech, size]);

  const cultivarName = (code: string) => catalog?.cultivars.find((c) => c.code === code)?.name ?? code;
  async function ask(c: LandCategoryDto) {
    const d = district[c.categoryId] ?? c.offers.find((o) => o.lots > 0)?.districtId;
    if (!d) return;
    setBusy(true); setError(null);
    try { setQuote(await farmApi.landQuote({ categoryId: c.categoryId, districtId: d, units }, newIdempotencyKey())); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function confirm() {
    if (!quote) return;
    setBusy(true);
    try {
      const r = await farmApi.acceptLandQuote(quote.quoteId, newIdempotencyKey());
      setDone(`Acquisto completato: € ${r.total}. Acquisti fatti in questa categoria: ${r.counter}. Trovi gli uliveti in Agricoltura.`);
      setQuote(null); onChanged(); void load();
    } catch (e) { setError(errorText(e)); setQuote(null); } finally { setBusy(false); }
  }
  const after = (total: string) => subtractMoney(company.cash.available, total);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Terreni</h1>
          <p>Uliveti già radicati per cultivar, tecnologia, età e taglia, dagli ettari reali dei distretti. Ogni categoria ha il suo contatore:
            il prezzo sale a ogni acquisto della stessa categoria (cambiare distretto non lo azzera); taglia o età diverse ripartono dal prezzo base. Onere 2%.</p>
        </div>
      </div>
      <div className="controls" data-tutorial="land-market">
        <div className="field"><label htmlFor="cv">Cultivar</label>
          <select id="cv" value={cultivar} onChange={(e) => setCultivar(e.target.value)}><option value="">Tutte</option>
            {(catalog?.cultivars ?? []).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor="tech">Tecnologia</label>
          <select id="tech" value={tech} onChange={(e) => setTech(e.target.value)}><option value="">Tutte</option>
            {Object.entries(TECH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label htmlFor="size">Taglia</label>
          <select id="size" value={size} onChange={(e) => setSize(e.target.value)}>{SIZES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
        <div className="field"><label htmlFor="units">Lotti</label>
          <input id="units" type="number" min={1} max={20} value={units} onChange={(e) => setUnits(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} /></div>
      </div>
      <p className="hint">L’uliveto fruttifica nell’annata in corso; ad annata avviata paghi anche le lavorazioni standard già eseguite. Il sovrapprezzo oltre il prezzo base non è recuperabile e non conta come garanzia per la banca.</p>
      {done && <div className="notice" role="status">{done}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead><tr>
            <th scope="col">Categoria</th><th scope="col" className="r">Età</th><th scope="col" className="r">Ettari</th><th scope="col" className="r">Base €/ha</th>
            <th scope="col" className="r">Acquisti fatti</th><th scope="col" className="r">Prezzo ora</th><th scope="col" className="r">Con onere</th>
            <th scope="col">Distretto</th><th scope="col"><span className="sr-only">Azione</span></th>
          </tr></thead>
          <tbody>
            {rows?.map((c) => {
              const offers = c.offers.filter((o) => o.lots > 0);
              return (
                <tr key={c.categoryId}>
                  <td>{cultivarName(c.cultivar)} · {TECH[c.tech]}</td>
                  <td className="r num">{c.age}</td><td className="r num">{c.areaHa}</td>
                  <td className="r num">{formatEuro(String(c.basePerHa))}</td><td className="r num">{c.counter}</td>
                  <td className="r num">{formatEuro(c.marginalPrice)}{c.counter > 0 && <small> ×{c.multiplier.toLocaleString('it-IT', { maximumFractionDigits: 3 })}</small>}</td>
                  <td className="r num"><b>{formatEuro(c.total)}</b></td>
                  <td>{offers.length ? (
                    <select aria-label="Distretto" value={district[c.categoryId] ?? offers[0]!.districtId} onChange={(e) => setDistrict({ ...district, [c.categoryId]: e.target.value })}>
                      {offers.map((o) => <option key={o.districtId} value={o.districtId}>{o.name} ({o.lots} lotti)</option>)}
                    </select>) : <span className="muted">Nessun lotto disponibile</span>}</td>
                  <td className="r"><button className="btn btn-small" disabled={busy || !offers.length} onClick={() => void ask(c)}>Preventivo</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {quote && (
        <Dialog title={`Preventivo ${quote.units} × ${quote.categoryId}`} onClose={() => !busy && setQuote(null)} footer={
          <><button className="btn btn-quiet" onClick={() => setQuote(null)} disabled={busy}>Annulla</button>
            <button className="btn" onClick={() => void confirm()} disabled={busy || quote.warnings.length > 0}>{busy ? 'Acquisto in corso…' : `Conferma ${formatEuro(quote.total, { cents: true })}`}</button></>
        }>
          <dl className="kv">
            {quote.lines.map((l) => (
              <Fragment key={l.count}>
                <dt>Lotto {l.count + 1} (acquisti fatti {l.count})</dt>
                <dd className="num">{formatEuro(l.physical)}{Number(l.premium) > 0 && <> + sovrapprezzo {formatEuro(l.premium)}</>} + onere {formatEuro(l.fee)} = <b>{formatEuro(l.total, { cents: true })}</b></dd>
              </Fragment>
            ))}
            <dt>Lavorazioni già eseguite (stima)</dt><dd className="num">{formatEuro(quote.careEstimate, { cents: true })}</dd>
            <dt className="total">Totale</dt><dd className="num total">{formatEuro(quote.total, { cents: true })}</dd>
            <dt>Cassa disponibile dopo</dt><dd className="num">{formatEuro(after(quote.total), { cents: true })}</dd>
            <dt>Valido fino alle</dt><dd>{new Date(quote.expiresAt).toLocaleTimeString('it-IT')}</dd>
          </dl>
          {quote.warnings.map((w) => <div key={w} className="error-box" role="alert">{w}</div>)}
          <p className="hint">Il server riverifica contatore, disponibilità del distretto, tetto del 20% e cassa alla conferma.</p>
        </Dialog>
      )}
    </div>
  );
}
