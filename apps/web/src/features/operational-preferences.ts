import { useState } from 'react';
import { useSession } from './session';

const preferences = new Map<string, string>();
/** Solo filtri visuali; mai quantità, idempotency key, preventivi o autorizzazioni. */
export function useOperationalFilter(name: string, fallback: string): [string, (value: string) => void] {
  const { me } = useSession();
  const scope = me?.company ? JSON.stringify([me.user.id, me.worldId, me.company.id, name]) : null;
  const [local, setLocal] = useState<{ scope: string | null; value: string } | null>(null);
  const value = local && local.scope === scope ? local.value : (scope ? preferences.get(scope) : undefined) ?? fallback;
  return [value, (next) => {
    if (scope) {
      preferences.delete(scope);
      preferences.set(scope, next);
      if (preferences.size > 128) {
        const oldest = preferences.keys().next().value;
        if (oldest !== undefined) preferences.delete(oldest);
      }
    }
    setLocal({ scope, value: next });
  }];
}
