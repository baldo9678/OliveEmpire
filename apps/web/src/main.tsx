/**
 * Avvio dell'interfaccia secondo il motore servito dall'API (`/api/v1/health` → `engine`):
 * - `3.5.22` → nuova shell (M02) con Design System e routing da Navigation.json;
 * - qualunque altro caso (incluso API non raggiungibile) → interfaccia legacy invariata.
 * Le due interfacce sono caricate in modo differito e non condividono CSS globale.
 */
async function detectEngine(): Promise<string> {
  try {
    const res = await fetch('/api/v1/health', { credentials: 'include' });
    if (!res.ok) return 'legacy';
    const body = (await res.json()) as { engine?: string };
    return body.engine ?? 'legacy';
  } catch {
    return 'legacy';
  }
}

const root = document.getElementById('root')!;
void detectEngine().then(async (engine) => {
  if (engine === '3.5.22') {
    const { boot } = await import('./features/boot');
    boot(root);
  } else {
    const { bootLegacy } = await import('./legacy-boot');
    bootLegacy(root);
  }
});
