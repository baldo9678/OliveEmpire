/** Ricerca locale sui soli campi esplicitamente autorizzati dalla schermata. */
export function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it-IT').trim();
}
export function matchesSearch(query: string, value: string): boolean {
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const text = normalizeSearch(value);
  return terms.every((term) => text.includes(term));
}
