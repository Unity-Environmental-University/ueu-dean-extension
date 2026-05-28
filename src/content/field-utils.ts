/**
 * Shared field formatting utilities.
 *
 * Telos: hold pure string-cleanup helpers used by more than one loader,
 *   so consumers don't grow their own near-duplicates of the same regex.
 * Arete: every function here is pure (null in → null out, string in →
 *   string out, no I/O). If this file ever needs more than ~3 helpers
 *   it has outgrown its purpose; merge into case-helpers.ts.
 *
 * (Currently one function. Considered a merge candidate during reorg —
 * the boundary between this and case-helpers.ts is thin.)
 */

/** Strip human-readable date suffix from internal term codes.
 *  e.g. "DE5W04.07.25- April 7, 2025" → "DE5W04.07.25" */
export function cleanTermName(name: string | null): string | null {
  if (!name) return null
  return name.replace(/\s*-\s*[A-Za-z].*$/, "").trim()
}
