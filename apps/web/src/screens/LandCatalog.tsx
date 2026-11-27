import type { CompanyDto, LandQuoteDto, WorldStateDto } from '@olive/shared';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Dialog, errorText } from '../components/Ui';
import { api, farmApi, newIdempotencyKey, type FarmCatalog, type OrchardQuoteRow } from '../lib/api';
import { LAND_LABELS, formatEuro, subtractMoney } from '../lib/format';

type Mode = 'empty' | 'rooted';
interface Pending { title: string; lines: Array<[string, string]>; total: string; run: (key: string) => Promise<unknown> }

/**
 * Catalogo standard (§5): terreni vuoti e uliveti radicati, stesso prezzo per tutti, disponibilità
 * non esauribile. Nessuna offerta tra giocatori, nessun affitto.
 */
export function LandCatalog({ company, world, catalog, onChanged }: { company: CompanyDto; world: WorldStateDto; catalog: FarmCatalog | null; onChanged: () => void }) {
  const regions = world.regions.filter((r) => r.alphaEnabled);
  const [mode, setMode] = useState<Mode>('empty');
  const [region, setRegion] = useState(company.regionCode);
  const [hectares, setHectares] = useState(5);
  const [cultivar, setCultivar] = useState('nocellara');
  const [system, setSystem] = useState('traditional');
  const [age, setAge] = useState(20);
  const [land, setLand] = useState<LandQuoteDto[] | null>(null);
  const [rooted, setRooted] = useState<OrchardQuoteRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  // v3.5.3 §8 R: il mercato vende solo uliveti tradizionali; intensivi e superintensivi si piantano dal vivaio.
  const allowedSystems = useMemo(() => (catalog?.cultivars.find((c) => c.code === cultivar)?.allowedSystems ?? ['traditional']).filter((s): s is string => s === 'traditional') as string[], [catalog, cultivar]);
  useEffect(() => { if (!allowedSystems.includes(system)) setSystem('traditional'); }, [allowedSystems, system]);

  useEffect(() => {
    const t = setTimeout(() => {
      setError(null);
      if (mode === 'empty') api.landQuotes(region, hectares).then((r) => setLand(r.quotes)).catch(() => setError('Preventivi non disponibili. Riprova tra poco.'));
      else farmApi.orchardQuotes({ regionCode: region, hectares, cultivarCode: cultivar, systemCode: system, age }).then((r) => setRooted(r.quotes))
        .catch((e) => setError(errorText(e, 'Preventivi non disponibili.')));
    }, 150);
    return () => clearTimeout(t);
  }, [mode, region, hectares, cultivar, system, age]);

  async function confirm() {
    if (!pending) return;
    setBusy(true);
    try {
      await pending.run(newIdempotencyKey());
      setDone(`${pending.title}: completato. Trovi l’appezzamento in Agricoltura e sulla mappa.`);
      setPending(null);
      onChanged();
    } catch (e) {
      setError(errorText(e));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const label = (k: string, v: string) => LAND_LABELS[k]![v] ?? v;
  const after = (total: string) => subtractMoney(company.cash.available, total);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Terreni</h1>
          <p>Catalogo di sistema uguale per tutti i giocatori. Prezzo base unico di € 7.500/ha corretto per fertilità, acqua e pendenza, più il 2% di oneri sul valore acquistato.</p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Tipo di offerta">
        <button role="tab" aria-selected={mode === 'empty'} onClick={() => setMode('empty')}>Terreno vuoto</button>
        <button role="tab" aria-selected={mode === 'rooted'} onClick={() => setMode('rooted')}>Uliveto radicato</button>
      </div>
      <div className="controls">
        <div className="field"><label htmlFor="region">Regione</label>
          <select id="region" value={region} onChange={(e) => setRegion(e.target.value)}>{regions.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</select></div>
        <div className="field"><label htmlFor="ha">Superficie: <span className="num">{hectares} ha</span></label>
          <input id="ha" type="range" min={1} max={30} value={hectares} onChange={(e) => setHectares(Number(e.target.value))} /></div>
        {mode === 'rooted' && catalog && (
          <>
            <div className="field"><label htmlFor="cv">Cultivar</label>
              <select id="cv" value={cultivar} onChange={(e) => setCultivar(e.target.value)}>{catalog.cultivars.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
            <div className="field"><label htmlFor="sys">Impianto</label>
              <select id="sys" value={system} onChange={(e) => setSystem(e.target.value)}>{catalog.plantingSystems.filter((s) => allowedSystems.includes(s.code)).map((s) => <option key={s.code} value={s.code}>{s.name} ({s.treesPerHa}/ha)</option>)}</select></div>
            <div className="field"><label htmlFor="age">Età piante</label>
              <select id="age" value={age} onChange={(e) => setAge(Number(e.target.value))}>{catalog.rootedAges.map((a) => <option key={a} value={a}>{a} anni</option>)}</select></div>
          </>
        )}
      </div>
      {mode === 'rooted' && <p className="hint">Solo uliveti tradizionali: intensivi e superintensivi (solo olio) si realizzano dal vivaio su terreno nudo. L’uliveto fruttifica nell’annata in corso. Se compri ad annata avviata paghi anche le lavorazioni già eseguite dal sistema (concimazione, trinciatura, trattamenti): il prezzo dipende dal momento dell’acquisto.</p>}
      {done && <div className="notice" role="status">{done}</div>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Fertilità</th><th scope="col">Acqua</th><th scope="col">Pendenza</th>
              {mode === 'rooted' && <th scope="col" className="r">Piante</th>}
              <th scope="col" className="r">Terreno</th>
              {mode === 'rooted' && <th scope="col" className="r">Valore piante</th>}
              {mode === 'rooted' && <th scope="col" className="r">Lavorazioni annata</th>}
              <th scope="col" className="r">Oneri</th><th scope="col" className="r">Totale</th><th scope="col" className="r">Cassa dopo</th><th scope="col"><span className="sr-only">Azione</span></th>
            </tr>
          </thead>
          <tbody>
            {mode === 'empty' && land?.map((q) => {
              const a = after(q.total);
              return (
                <tr key={q.templateId}>
                  <td>{label('fertility', q.fertility)}</td><td>{label('water', q.water)}</td><td>{label('slope', q.slope)}</td>
                  <td className="r num">{formatEuro(q.landValue, { cents: true })}</td><td className="r num">{formatEuro(q.acquisitionFee, { cents: true })}</td>
                  <td className="r num"><b>{formatEuro(q.total, { cents: true })}</b></td>
                  <td className="r num" style={{ color: a.startsWith('-') ? 'var(--danger)' : undefined }}>{a.startsWith('-') ? 'Fondi insufficienti' : formatEuro(a)}</td>
                  <td className="r"><button className="btn btn-small" disabled={a.startsWith('-')} onClick={() => setPending({
                    title: `Acquisto terreno ${hectares} ha`, total: q.total,
                    lines: [['Regione', regions.find((r) => r.code === region)?.name ?? region], ['Caratteristiche', `${label('fertility', q.fertility)} / acqua ${label('water', q.water).toLowerCase()} / ${label('slope', q.slope).toLowerCase()}`],
                      ['Valore terreno', formatEuro(q.landValue, { cents: true })], ['Oneri 2%', formatEuro(q.acquisitionFee, { cents: true })]],
                    run: (key) => farmApi.buyLand({ templateId: q.templateId, hectares }, key),
                  })}>Acquista</button></td>
                </tr>
              );
            })}
            {mode === 'rooted' && rooted?.map((q) => {
              const a = after(q.total);
              return (
                <tr key={q.templateId}>
                  <td>{label('fertility', q.fertility)}</td><td>{label('water', q.water)}</td><td>{label('slope', q.slope)}</td>
                  <td className="r num">{q.trees.toLocaleString('it-IT')}</td>
                  <td className="r num">{formatEuro(q.landValue)}</td><td className="r num">{formatEuro(q.treesValue)}</td>
                  <td className="r num">{formatEuro(q.careCost, { cents: true })}</td>
                  <td className="r num">{formatEuro(q.acquisitionFee)}</td><td className="r num"><b>{formatEuro(q.total, { cents: true })}</b></td>
                  <td className="r num" style={{ color: a.startsWith('-') ? 'var(--danger)' : undefined }}>{a.startsWith('-') ? 'Fondi insufficienti' : formatEuro(a)}</td>
                  <td className="r"><button className="btn btn-small" disabled={a.startsWith('-')} onClick={() => setPending({
                    title: `Acquisto uliveto ${hectares} ha`, total: q.total,
                    lines: [['Impianto', `${catalog?.cultivars.find((c) => c.code === cultivar)?.name}, ${catalog?.plantingSystems.find((s) => s.code === system)?.name.toLowerCase()}, ${age} anni`],
                      ['Piante', `${q.trees.toLocaleString('it-IT')} a ${formatEuro(q.pricePerTree, { cents: true })}`], ['Terreno', formatEuro(q.landValue, { cents: true })],
                      ['Valore piante', formatEuro(q.treesValue, { cents: true })], ['Oneri 2% (terreno e piante)', formatEuro(q.acquisitionFee, { cents: true })],
                      ['Lavorazioni già eseguite', q.careOps.length ? `${q.careOps.map((o) => ({ fertilization: 'concimazione', mulching: 'trinciatura', treatment: o.treatmentCode === 'fly_control' ? 'antimosca' : 'rameico' }[o.code])).join(', ')}: ${formatEuro(q.careCost, { cents: true })}` : 'nessuna']],
                    run: (key) => farmApi.buyOrchard({ templateId: q.templateId, hectares, cultivarCode: cultivar, systemCode: system, age }, key),
                  })}>Acquista</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pending && (
        <Dialog title={pending.title} onClose={() => !busy && setPending(null)} footer={
          <><button className="btn btn-quiet" onClick={() => setPending(null)} disabled={busy}>Annulla</button>
            <button className="btn" onClick={confirm} disabled={busy}>{busy ? 'Acquisto in corso…' : `Conferma ${formatEuro(pending.total, { cents: true })}`}</button></>
        }>
          <dl className="kv">
            {pending.lines.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}
            <dt className="total">Totale</dt><dd className="num total">{formatEuro(pending.total, { cents: true })}</dd>
            <dt>Cassa disponibile dopo</dt><dd className="num">{formatEuro(after(pending.total), { cents: true })}</dd>
          </dl>
          <p className="hint">Il prezzo è ricalcolato dal server al momento della conferma.</p>
        </Dialog>
      )}
    </div>
  );
}
