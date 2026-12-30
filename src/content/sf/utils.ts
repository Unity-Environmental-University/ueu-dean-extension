/**
 * Term labels.
 * Telos: Keep course displays consistent across loaders.
 * Arete: Strip the date suffix without changing the stored term name.
 */
export function cleanTermName(name: string | null): string | null {
  if (!name) return null
  return name.replace(/\s*-\s*[A-Za-z].*$/, "").trim()
}
