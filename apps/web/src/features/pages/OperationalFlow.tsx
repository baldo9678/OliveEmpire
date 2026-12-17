import { Link, useRouter } from '../../routes/router';
import { operationalFlow } from '../../routes/operational-flow';

/** Scorciatoie di navigazione: non autorizzano lavori né attestano la fattibilità. */
export function OperationalFlow() {
  const { path, search } = useRouter();
  const links = operationalFlow(path, search);
  if (!links.length) return null;
  return <details className="oe-card oe-operational-flow" style={{ padding: 8 }}>
    <summary><strong>Passaggi della filiera</strong></summary>
    <nav aria-label="Passaggi della filiera" className="oe-row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {links.map((item) => <Link key={item.screen} to={item.href} className="oe-btn oe-btn--secondary" aria-current={item.active ? 'page' : undefined}>{item.label}{item.needsSite ? ' (scegli sede)' : ''}</Link>)}
    </nav>
    <p className="oe-meta">Scorciatoie fra le schermate esistenti. Disponibilità e compatibilità vengono verificate nella destinazione.</p>
  </details>;
}
