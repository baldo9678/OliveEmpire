import { useState } from 'react';
import { Button } from '../ui/primitives';
import { DraftStore, draftScope, validatedDraft, type Draft, type DraftSchema } from '../ui/operational-presets';
import { useSession } from './session';
const store = new DraftStore();
/** Explicit, session-only form template. No entity IDs, quote, price or authorization stored. */
export function OperationalPreset({ operation, context, value, schema, onRestore, disabled = false }: { operation: string; context: string; value: Draft; schema: DraftSchema; onRestore: (draft: Draft) => void; disabled?: boolean }) {
  const { me } = useSession();
  const [, redraw] = useState(0);
  const scope = me?.company ? draftScope(me.user.id, String(me.worldId), me.company.id, operation, context) : null;
  if (!scope) return null;
  const saved = store.read(scope, schema);
  const valid = validatedDraft(value, schema);
  return <div className="oe-stack oe-operational-preset">
    <div className="oe-row" style={{flexWrap:'wrap'}}>
      <Button variant="secondary" {...(disabled || !valid ? {disabledReason:'Configurazione non valida o operazione in corso'} : {})} onClick={() => { if (!disabled && valid) { store.save(scope, valid, schema); redraw(n => n+1); } }}>Salva configurazione</Button>
      <Button variant="secondary" {...(disabled || !saved ? {disabledReason:'Nessuna configurazione compatibile salvata'} : {})} onClick={() => { if (!disabled && saved) onRestore(saved); }}>Riprendi configurazione</Button>
      {saved ? <Button variant="secondary" {...(disabled ? {disabledReason:'Operazione in corso'} : {})} onClick={() => { if (!disabled) {store.remove(scope); redraw(n => n+1);} }}>Dimentica</Button> : null}
    </div>
    <p className="oe-meta">Solo parametri della sessione: verifica le risorse attuali, calcola un nuovo preventivo e conferma.</p>
  </div>;
}
