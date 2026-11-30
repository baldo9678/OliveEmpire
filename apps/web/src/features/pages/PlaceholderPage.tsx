import type { NavScreen } from '../../routes/navigation';
import { EmptyState, LockedAction, StatusLabel } from '../../ui/components';
import { Banner } from '../../ui/primitives';
import { screenById } from '../../routes/navigation';
import { pathOf } from '../../routes/navigation';

/** Schermata specificata ma non ancora sviluppata: stato esplicito, nessun comando e nessun dato simulato. */
export function PlaceholderPage({ screen }: { screen: NavScreen }) {
  const parent = screen.parent ? screenById(screen.parent) : undefined;
  const parentPath = parent ? pathOf(parent.id) : null;
  const needsParam = screen.requiredPathParams.length > 0;
  return (
    <div className="oe-stack">
      <div className="oe-page-head"><div><h1>{screen.label}</h1><p className="oe-meta">{screen.id} · {screen.path}</p></div><StatusLabel state="locked" label="Non ancora implementata" /></div>
      <Banner tone="info" title="Sezione in attesa di sviluppo">
        Questa schermata è definita in Navigation.json e nel Registro UX ma non è ancora stata sviluppata in questa fase. Non contiene dati né comandi: nessuna operazione è simulata.
      </Banner>
      {needsParam
        ? <EmptyState title="Oggetto non disponibile" kind="no_data"
            message={`Questa pagina si apre da un elenco scegliendo un elemento (${screen.requiredPathParams.join(', ')}); finché il modulo non è attivo non esistono oggetti da mostrare.`}
            {...(parentPath && !parentPath.includes(':') ? { cta: { label: `Torna a ${parent!.label}`, href: parentPath } } : {})} />
        : <LockedAction label={screen.label} kind="not_implemented" reason="Le funzioni di questa sezione arriveranno con i moduli successivi della roadmap; fino ad allora non sono disponibili azioni." />}
    </div>
  );
}
