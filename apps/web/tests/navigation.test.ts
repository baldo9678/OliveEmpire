/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ancestry, menuPresentation, QUICK_ROOT_IDS, menuRootFor, pathOf, PROFILE, ROOTS, SCREENS, screenById, screenForPath } from '../src/routes/navigation';

const raw = JSON.parse(readFileSync(new URL('../../../docs/Navigation.json', import.meta.url), 'utf8')) as { screens: { id: string; path?: string | null; presentation: string }[]; shell: { sidebar: { label: string; target: string }[] } };

describe('M02 — adapter di Navigation.json', () => {
  it('legge tutte le 100 schermate e le nove root + profilo, senza duplicare dati', () => {
    expect(SCREENS).toHaveLength(raw.screens.length);
    expect(SCREENS).toHaveLength(100);
    expect(ROOTS).toHaveLength(9);
    expect(ROOTS.map((r) => r.label)).toEqual(raw.shell.sidebar.map((r) => r.label));
    expect(ROOTS.map((r) => r.target)).toEqual(['OE-001', 'OE-002', 'OE-003', 'OE-004', 'OE-005', 'OE-006', 'OE-007', 'OE-008', 'OE-009']);
    expect(PROFILE.target).toBe('OE-038');
    for (const r of ROOTS) expect(pathOf(r.target), r.label).toMatch(/^\/[a-z-]+$/);
  });

  it('ogni route canonica si risolve nella propria schermata (parametri compresi)', () => {
    for (const s of SCREENS.filter((x) => x.path && x.presentation === 'route')) {
      const concrete = s.path!.replace(/:[A-Za-z]+/g, 'abc123');
      expect(screenForPath(concrete)?.id, `${s.id} ${s.path}`).toBe(s.id);
    }
    expect(screenForPath('/non-esiste')).toBeUndefined();
    expect(screenForPath('/uliveti/')?.id).toBe('OE-002');
  });

  it('genitori e radici sono coerenti: la catena degli antenati termina in una root', () => {
    for (const s of SCREENS) {
      const chain = ancestry(s.id);
      expect(chain.at(-1)?.id).toBe(s.id);
      expect(chain.length).toBeGreaterThan(0);
      expect(chain.length).toBeLessThan(6);
    }
    expect(ancestry('OE-011').map((a) => a.id)).toEqual(['OE-002', 'OE-010', 'OE-011']);
    expect(menuRootFor(screenById('OE-011')!)).toMatchObject({ target: 'OE-002' });
    expect(menuRootFor(screenById('OE-038')!)).toBe('profile');
  });

  it('le schermate di Navigation senza percorso (varianti e dialoghi) non diventano route', () => {
    for (const s of SCREENS.filter((x) => !x.path)) expect(screenForPath(`/${s.id}`)).toBeUndefined();
  });
});


describe('Patch 10B — navigazione operativa', () => {
  it('mantiene tutte le nove radici e raggruppa le sezioni senza cambiare route', () => {
    expect(ROOTS.map(r => menuPresentation(r.target, r.label).group)).toEqual([
      'Panoramica', 'Produzione', 'Produzione', 'Produzione', 'Scambi e vendite', 'Scambi e vendite', 'Direzione aziendale', 'Direzione aziendale', 'Direzione aziendale',
    ]);
    expect(ROOTS.every(r => !!pathOf(r.target))).toBe(true);
    expect(menuPresentation('OE-009', 'Consorzio').label).toBe('Consorzio');
  });
  it('mantiene quattro scorciatoie mobili, inclusi magazzino e impianti', () => {
    expect(QUICK_ROOT_IDS).toEqual(['OE-001', 'OE-002', 'OE-003', 'OE-004']);
    expect(QUICK_ROOT_IDS.every(id => ROOTS.some(r => r.target === id))).toBe(true);
    expect(menuPresentation('unknown', 'Altro').label).toBe('Altro');
  });
});
