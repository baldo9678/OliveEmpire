import { EmptyState } from '../../ui/components';

export function NotFoundPage() {
  return <div className="oe-stack"><h1>Pagina non trovata</h1><EmptyState title="Questo indirizzo non corrisponde a nessuna schermata" kind="no_results" cta={{ label: 'Vai alla Dashboard', href: '/dashboard' }} /></div>;
}
