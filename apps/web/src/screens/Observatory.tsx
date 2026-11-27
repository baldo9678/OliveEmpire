import { useEffect, useState } from 'react';
import { errorText } from '../components/Ui';
import { observatoryApi, type MarketObservatory } from '../lib/api';

/**
 * v3.5.3 consolidato §1.1 — osservatorio del mercato (Base): per ogni cultivar fabbisogno strutturale (indipendente dal numero
 * di giocatori), produzione dei giocatori ora e nell'annata successiva, offerta e capacità NPC, saturazione e fattore di mercato
 * (D/O)^0,65; superficie per regione. Il fattore di mercato è informativo finché i prezzi per segmento non sono attivi.
 */
const t = (n: number) => `${Math.round(n).toLocaleString('it-IT')} t`;
const pct = (n: number, d = 1) => `${(n * 100).toLocaleString('it-IT', { maximumFractionDigits: d })}%`;

export function Observatory({ revision, regionNames }: { revision: number; regionNames: Record<string, string> }) {
  const [o, setO] = useState<MarketObservatory | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { observatoryApi.get().then((x) => { setO(x); setError(null); }).catch((e) => setError(errorText(e))); }, [revision]);
  if (!o) return <div className="page">{error ? <div className="error-box" role="alert">{error}</div> : <p className="muted">Caricamento osservatorio…</p>}</div>;
  return (
    <div className="page">
      <div className="page-head"><div><h1>Osservatorio del mercato</h1>
        <p>Il mercato esiste anche senza giocatori: la domanda finale è di {(o.structural.oilLitres / 1e9).toLocaleString('it-IT')} miliardi di litri d’olio e
          {' '}{o.structural.tableFinishedTons.toLocaleString('it-IT')} t di olive da mensa per annata, ripartita fra le cultivar. Gli NPC producono la parte che i giocatori
          non coprono e si adeguano gradualmente (media di 4 annate). Più giocatori su una cultivar non spostano domanda dalle altre.</p></div></div>
      {error && <div className="error-box" role="alert">{error}</div>}
      <p className="small muted">Annata {o.season}. {o.pricesActive
        ? 'I prezzi per cultivar seguono il fattore di mercato.'
        : 'Fattore di mercato informativo: i prezzi per cultivar si attiveranno dopo la taratura; oggi valgono le quotazioni del mercato agricolo.'}
        {' '}Domanda accessibile: {pct(o.structural.accessibleSplit.personal, 0)} reti personali, {pct(o.structural.accessibleSplit.shared, 0)} mercato condiviso, {pct(o.structural.accessibleSplit.tenders, 0)} grandi gare.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Cultivar</th><th scope="col" className="r">Fabbisogno fresco</th><th scope="col" className="r">Giocatori ora</th><th scope="col" className="r">Giocatori prossima annata</th>
            <th scope="col" className="r">NPC</th><th scope="col" className="r">Capacità NPC</th><th scope="col" className="r">Saturazione</th><th scope="col" className="r">Fattore di mercato</th></tr></thead>
          <tbody>{o.segments.map((s) => (
            <tr key={s.cultivar}>
              <td>{s.name}<div className="small muted">{s.oilLitres > 0 ? `${(s.oilLitres / 1e6).toLocaleString('it-IT', { maximumFractionDigits: 0 })} mln L olio` : 'nessuna quota olio dedicata'}
                {s.tableFinishedTons > 0 ? ` · ${t(s.tableFinishedTons)} mensa` : ''}</div></td>
              <td className="r num">{t(s.needTons)}<div className="small muted">{s.equivHa.toLocaleString('it-IT')} ha equivalenti</div></td>
              <td className="r num">{t(s.playerTons)}<div className="small muted">{pct(s.playerShare, 2)}</div></td>
              <td className="r num">{t(s.playerNextTons)}</td>
              <td className="r num">{t(s.npcTons)}</td>
              <td className="r num">{t(s.npcCapacityTons)}</td>
              <td className="r num">{pct(s.saturation)}</td>
              <td className="r num">×{s.priceFactor.toLocaleString('it-IT', { maximumFractionDigits: 3 })}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <section className="panel" aria-labelledby="land-h">
        <h2 id="land-h">Superficie per regione</h2>
        <p className="small muted">Superficie fisica finita, condivisa da NPC e giocatori: comprare un terreno lo toglie alla riserva NPC, non crea ettari nuovi.</p>
        <div className="table-wrap"><table>
          <thead><tr><th scope="col">Regione</th><th scope="col" className="r">Totale</th><th scope="col" className="r">Giocatori</th><th scope="col" className="r">Agricoltori delle reti</th><th scope="col" className="r">Disponibile</th></tr></thead>
          <tbody>{o.land.filter((l) => l.totalHa > 0).map((l) => (
            <tr key={l.regionCode}><td>{regionNames[l.regionCode] ?? l.regionCode}</td>
              <td className="r num">{l.totalHa.toLocaleString('it-IT')} ha</td><td className="r num">{l.playerHa.toLocaleString('it-IT')} ha</td>
              <td className="r num">{l.networkHa.toLocaleString('it-IT')} ha</td><td className="r num">{l.availableHa.toLocaleString('it-IT')} ha</td></tr>
          ))}</tbody>
        </table></div>
      </section>
    </div>
  );
}
