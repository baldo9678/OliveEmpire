export type Draft = Record<string, string>;
export type DraftSchema = Record<string, (value: string) => boolean>;
export const oneOf = (...values: string[]) => (value: string) => values.includes(value);
export const numeric = (min: number, max: number, integer = false) => (value: string) => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max && (!integer || Number.isInteger(Number(value)));
export function validatedDraft(value: unknown, schema: DraftSchema): Draft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const result: Draft = {};
  for (const [key, validate] of Object.entries(schema)) {
    const v = input[key];
    if (typeof v !== 'string' || !validate(v)) return null;
    result[key] = v;
  }
  return result;
}
export function draftScope(user: string, world: string, company: string, operation: string, context: string): string {
  return JSON.stringify([user, world, company, operation, context]);
}
export class DraftStore {
  private entries = new Map<string, Draft>();
  constructor(private readonly limit = 128) {}
  save(key: string, value: unknown, schema: DraftSchema): boolean {
    const draft = validatedDraft(value, schema);
    if (!draft) return false;
    this.entries.delete(key); this.entries.set(key, draft);
    if (this.entries.size > this.limit) { const first = this.entries.keys().next().value; if (first !== undefined) this.entries.delete(first); }
    return true;
  }
  read(key: string, schema: DraftSchema): Draft | null { return validatedDraft(this.entries.get(key), schema); }
  remove(key: string) { this.entries.delete(key); }
}
