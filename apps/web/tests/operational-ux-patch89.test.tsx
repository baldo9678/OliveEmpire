import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { matchesSearch } from '../src/ui/operational-search';
import { operationalFlow, flowHref, flowId } from '../src/routes/operational-flow';
import { DataTable } from '../src/ui/components';
import { screenForPath } from '../src/routes/navigation';

describe('Patch 8–9 A: ricerca e continuità', () => {
  it('ricerca multi termine, senza distinzione di accenti o maiuscole', () => {
    expect(matchesSearch('NOCELLARA olio', 'Olio Nocellara')).toBe(true);
    expect(matchesSearch('qualita', 'Qualità 90')).toBe(true);
    expect(matchesSearch('olio 2027', 'Olio 2026')).toBe(false);
    expect(matchesSearch('   ', 'qualsiasi')).toBe(true);
  });
  it('usa la sede reale del percorso industriale', () => {
    const site = '11111111-2222-4333-8444-555555555555';
    const links = operationalFlow(`/stabilimenti/${site}/ricezione`);
    expect(links.find(x => x.screen === 'OE-020')?.href).toBe(`/stabilimenti/${site}/cisterne`);
    expect(links.find(x => x.screen === 'OE-061')?.active).toBe(true);
    expect(links.every(x => !!screenForPath(x.href.split('?')[0]!))).toBe(true);
    expect(links.find(x => x.screen === 'OE-004')?.href).toBe(`/magazzino?site=${site}`);
  });
  it('mantiene la sede dal magazzino e trasmette solo ID validi', () => {
    const site='11111111-2222-4333-8444-555555555555'; const lot='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    expect(operationalFlow('/magazzino',`?site=${site}`).find(x=>x.screen==='OE-020')?.href).toBe(`/stabilimenti/${site}/cisterne`);
    expect(flowHref('/magazzino',site,lot)).toBe(`/magazzino?site=${site}&lot=${lot}`);
    expect(flowHref('/magazzino','invalid','invalid')).toBe('/magazzino');
    expect(flowId(null)).toBeUndefined();
    expect(operationalFlow('/magazzino',`?site=${site}&lot=${lot}`).every(x=>!x.href.includes(lot))).toBe(true);
  });
  it('senza sede rimanda alla scelta, non inventa un identificativo', () => {
    const links = operationalFlow('/magazzino');
    expect(links.find(x => x.screen === 'OE-061')?.needsSite).toBe(true);
    expect(links.find(x => x.screen === 'OE-061')?.href).toBe('/stabilimenti');
    expect(operationalFlow('/login')).toEqual([]);
  });
  it('ricerca opt-in e ordinamento esplicito, non cambiano la selezione', () => {
    const rows = [{ id: 'a', name: 'Olio' }];
    const columns = [{ key: 'n', header: 'Merce', render: (r: typeof rows[number]) => r.name, sortValue: (r: typeof rows[number]) => r.name }];
    const markup = renderToStaticMarkup(<DataTable caption="Scorte" rows={rows} rowId={r => r.id} columns={columns} searchValue={r => r.name} />);
    expect(markup).toContain('type="search"');
    expect(markup).toContain('oe-operational-table');
    expect(markup).toContain('class="oe-input"');
    expect(markup).toContain('1 di 1 righe');
    expect(renderToStaticMarkup(<DataTable caption="Scorte" rows={rows} rowId={r => r.id} columns={columns} />)).not.toContain('type="search"');
  });
});
