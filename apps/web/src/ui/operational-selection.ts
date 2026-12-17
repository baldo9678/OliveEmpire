/** Preserve explicit selections, append only eligible IDs up to the API limit. */
export function addSelection(current: readonly string[], candidates: readonly string[], limit: number): string[] {
  return [...new Set([...current, ...candidates])].slice(0, Math.max(0, Math.floor(limit)));
}
