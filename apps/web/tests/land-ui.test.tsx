import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { screenForPath, screenById } from '../src/routes/navigation';
import { pct, plotPath, purchasePath } from '../src/features/pages/land/shared';
import { ConfirmDialog, DataTable } from '../src/ui/components';

describe('M03 — routing e componenti delle schermate terreni', () => {
  it('le route canoniche di Navigation.json risolvono le schermate M03-S01/S02', () => {
    expect(screenForPath('/uliveti')?.id).toBe('OE-002');
    expect(screenForPath('/uliveti/mappa')?.id).toBe('OE-010');
    expect(screenForPath('/uliveti/acquisto')?.id).toBe('OE-011');
    expect(screenForPath('/uliveti/terreni/7b8f2c1e-0000-4000-8000-000000000000')?.id).toBe('OE-012');
    expect(screenForPath('/uliveti/mezzi')?.id).toBe('OE-014');
    expect(screenById('OE-013')?.presentation).toBe('dialog');
    expect(screenForPath(plotPath('abc'))?.id).toBe('OE-012');
    expect(screenForPath(purchasePath().split('?')[0]!)?.id).toBe('OE-011');
  });

  it('percorsi con parametri codificati e percentuali da stringhe decimali', () => {
    expect(purchasePath('IT-NOCELLARA-01', 'NOCELLARA-T-5-10')).toBe('/uliveti/acquisto?distretto=IT-NOCELLARA-01&sku=NOCELLARA-T-5-10');
    expect(pct('0.95', 0)).toBe('95%');
    expect(pct('0.000200', 2)).toBe('0,02%');
  });

  it('ConfirmDialog con motivo di blocco: conferma disabilitata e motivo visibile', () => {
    const out = renderToStaticMarkup(<ConfirmDialog open title="Trattamenti" summary="s" confirmLabel="Autorizza" confirmDisabledReason="P0-26 non risolto" onConfirm={() => {}} onCancel={() => {}} />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('P0-26 non risolto');
    expect(renderToStaticMarkup(<ConfirmDialog open title="t" summary="s" confirmLabel="Ok" onConfirm={() => {}} onCancel={() => {}} />)).not.toContain('aria-disabled="true"');
  });

  it('DataTable selezionabile: riga focalizzabile da tastiera', () => {
    const cols = [{ key: 'a', header: 'A', render: (r: { a: string }) => r.a }];
    const out = renderToStaticMarkup(<DataTable caption="c" columns={cols} rows={[{ a: 'x' }]} rowId={(r) => r.a} onSelect={() => {}} />);
    expect(out).toMatch(/<tr[^>]*tabindex="0"/);
    expect(renderToStaticMarkup(<DataTable caption="c" columns={cols} rows={[{ a: 'x' }]} rowId={(r) => r.a} />)).not.toMatch(/<tr[^>]*tabindex/);
  });
});
