/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as DS from '../src/ui/components';
import { CANONICAL_COMPONENTS } from '../src/ui/components';
import { formatDecimal, formatMoney, formatQuantity, formatRealDuration } from '../src/ui/format';

const doc = (f: string) => readFileSync(new URL(`../../../docs/${f}`, import.meta.url), 'utf8');
const registry = JSON.parse(doc('UX_Registry.json')) as { shared_contract: { components: string[]; states: string[] }; screens: { id: string; components: string[] }[] };
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('M02 — Design System: copertura e coerenza', () => {
  it('implementa una sola volta i 26 componenti canonici del Registro UX', () => {
    expect([...CANONICAL_COMPONENTS].sort()).toEqual([...registry.shared_contract.components].sort());
    expect(registry.shared_contract.components).toHaveLength(26);
    for (const name of registry.shared_contract.components) expect(typeof (DS as Record<string, unknown>)[name], name).toBe('function');
  });

  it('ogni componente citato da una schermata del Registro è uno dei 26', () => {
    const known = new Set(registry.shared_contract.components);
    for (const s of registry.screens) for (const c of s.components) expect(known.has(c), `${s.id}: ${c}`).toBe(true);
  });

  it('i token CSS coincidono con il blocco :root di Design_System.md', () => {
    const md = doc('Design_System.md');
    const block = /```css\n:root \{([\s\S]*?)\n\}\n```/.exec(md)![1]!;
    const wanted = new Map([...block.matchAll(/(--oe-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    const css = readFileSync(new URL('../src/ui/tokens.css', import.meta.url), 'utf8');
    const have = new Map([...css.split('@media')[0]!.matchAll(/(--oe-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    expect(wanted.size).toBeGreaterThan(40);
    for (const [k, v] of wanted) expect(have.get(k), k).toBe(v);
  });

  it('nessun colore esadecimale arbitrario fuori dai token (CSS e componenti)', () => {
    const css = readFileSync(new URL('../src/ui/tokens.css', import.meta.url), 'utf8');
    const outside = css.replace(/:root \{[\s\S]*?\n\}/, '');
    expect(outside.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    for (const f of ['components/layout.tsx', 'components/data.tsx', 'components/feedback.tsx', 'primitives.tsx']) {
      expect(readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8').match(/#[0-9a-fA-F]{6}\b/g) ?? [], f).toEqual([]);
    }
  });
});

describe('M02 — formattazione italiana senza float', () => {
  it('importi, quantità, durate', () => {
    expect(formatMoney('250000.00')).toBe('€ 250.000,00');
    expect(formatMoney('0')).toBe('€ 0,00');
    expect(formatMoney('-1234.5')).toBe('−€ 1.234,50');
    expect(formatMoney('12345678901234567.89')).toBe('€ 12.345.678.901.234.567,89');
    expect(formatDecimal('1500')).toBe('1.500');
    expect(formatQuantity('2500', 'kg')).toBe('2.500 kg');
    expect(formatQuantity('10', 'm2')).toBe('10 m²');
    expect(formatRealDuration(2 * 3600_000 + 15 * 60_000)).toBe('2h 15m');
    expect(formatRealDuration(45_000)).toBe('45s');
    expect(formatRealDuration(-5)).toBe('0s');
  });
});

describe('M02 — comportamento dei componenti condivisi', () => {
  it('KPI e Money distinguono zero da non disponibile', () => {
    expect(html(<DS.Money value="0.00" />)).toContain('€ 0,00');
    expect(html(<DS.Money value={null} reason="modulo M08" />)).toContain('Non disponibile');
    expect(html(<DS.Money value={null} />)).not.toContain('€');
    const na = html(<DS.KPI label="Fido" value={{ status: 'unavailable', reason: 'arriva con M08' }} />);
    expect(na).toContain('Non disponibile'); expect(na).toContain('arriva con M08'); expect(na).not.toContain('€ 0');
    expect(html(<DS.KPI label="Utile" value={{ status: 'available', value: '0' }} />)).toContain('>0<');
  });

  it('CapacityMeter: libero = totale − occupato − prenotato aggiuntivo, senza doppio conteggio', () => {
    const t = html(<DS.CapacityMeter total={100} occupied={60} reservedAdditional={15} unit="pallet" />);
    expect(t).toContain('Libero 25 pallet su 100 pallet');
    expect(html(<DS.CapacityMeter total={100} occupied={90} reservedAdditional={20} unit="kg" />)).toContain('capacità superata');
  });

  it('StatusLabel: testo oltre al colore per tutti i 12 stati del registro', () => {
    for (const s of registry.shared_contract.states) {
      const out = html(<DS.StatusLabel state={s as DS.UiState} />);
      expect(out, s).toMatch(/oe-badge/);
      expect(out.replace(/<[^>]+>/g, '').trim().length, s).toBeGreaterThan(2);
    }
  });

  it('AlertList deduplica per id; EmptyState distingue i tre motivi; LockedAction i cinque requisiti', () => {
    const out = html(<DS.AlertList items={[{ id: 'a', severity: 'info', message: 'Uno', read: false }, { id: 'a', severity: 'info', message: 'Uno', read: false }, { id: 'b', severity: 'warning', message: 'Due', read: true }]} />);
    expect(out.match(/Uno/g)).toHaveLength(1);
    for (const k of ['no_data', 'no_results', 'not_unlocked'] as const) expect(html(<DS.EmptyState title="x" kind={k} />)).toContain(`data-empty-kind="${k}"`);
    for (const k of ['unlock', 'permission', 'resource', 'parameter', 'not_implemented'] as const) expect(html(<DS.LockedAction label="x" reason="r" kind={k} />)).toContain(`data-locked-kind="${k}"`);
  });

  it('QuoteSummary non inventa totali; DataTable gestisce loading/empty/failed; dialog chiuso non rende nulla', () => {
    const q = html(<DS.QuoteSummary state="unavailable" lines={[]} reason="parametro non definito" />);
    expect(q).toContain('parametro non definito'); expect(q).not.toContain('Totale');
    const cols = [{ key: 'a', header: 'A', render: (r: { a: string }) => r.a }];
    expect(html(<DS.DataTable caption="c" columns={cols} rows={[]} rowId={(r) => r.a} state="loading" />)).toContain('aria-busy="true"');
    expect(html(<DS.DataTable caption="c" columns={cols} rows={[]} rowId={(r) => r.a} emptyMessage="Nessuna riga" />)).toContain('Nessuna riga');
    expect(html(<DS.DataTable caption="c" columns={cols} rows={[]} rowId={(r) => r.a} state="failed" errorMessage="Errore" />)).toContain('role="alert"');
    expect(html(<DS.ConfirmDialog open={false} title="t" summary="s" confirmLabel="ok" onConfirm={() => {}} onCancel={() => {}} />)).toBe('');
    const open = html(<DS.ConfirmDialog open title="Conferma" summary="s" confirmLabel="Sì" onConfirm={() => {}} onCancel={() => {}} />);
    expect(open).toContain('role="dialog"'); expect(open).toContain('aria-modal="true"');
  });

  it('FormField associa etichetta, aiuto ed errore al campo', () => {
    const out = html(<DS.FormField label="Nome" value="" onChange={() => {}} help="aiuto" error="errore" />);
    expect(out).toContain('<label'); expect(out).toContain('aria-invalid="true"'); expect(out).toMatch(/aria-describedby="[^"]+ [^"]+"/); expect(out).toContain('role="alert"');
  });
});
