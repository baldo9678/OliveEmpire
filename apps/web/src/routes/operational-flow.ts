import { pathOf, screenForPath } from './navigation';

const stages = [
  { label: 'Agricoltura', screen: 'OE-054' },
  { label: 'Ricezione / molitura', screen: 'OE-061' },
  { label: 'Maturazione', screen: 'OE-019' },
  { label: 'Conservazione olio', screen: 'OE-020' },
  { label: 'Magazzino / packaging', screen: 'OE-004' },
  { label: 'Vendita', screen: 'OE-005' },
  { label: 'Commesse', screen: 'OE-028' },
  { label: 'Spedizioni', screen: 'OE-079' },
] as const;
const relevant = new Set(['OE-002','OE-012','OE-054','OE-003','OE-017','OE-019','OE-020','OE-061','OE-062','OE-066','OE-004','OE-080','OE-071','OE-079','OE-005','OE-023','OE-006','OE-025','OE-028']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function flowId(value: string | null | undefined): string | undefined { return value && uuid.test(value) ? value : undefined; }
export function flowHref(path: string, site?: string, lot?: string): string {
  const params = new URLSearchParams();
  if (flowId(site)) params.set('site', site!);
  if (flowId(lot)) params.set('lot', lot!);
  return params.size ? `${path}?${params}` : path;
}
export function operationalFlow(path: string, search = '') {
  const current = screenForPath(path);
  if (!current || !relevant.has(current.id)) return [];
  const siteMatch = /^\/stabilimenti\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i.exec(path);
  const siteId = siteMatch?.[1] ?? flowId(new URLSearchParams(search).get('site'));
  return stages.flatMap(({ label, screen }) => {
    const template = pathOf(screen);
    if (!template) return [];
    const needsSite = template.includes(':siteId');
    const href = needsSite ? (siteId ? template.replace(':siteId', siteId) : pathOf('OE-003')) : template;
    if (!href || href.includes(':') || !screenForPath(href)) return [];
    return [{ label, screen, href: !needsSite && siteId ? flowHref(href, siteId) : href, needsSite: needsSite && !siteId, active: current.id === screen }];
  });
}
