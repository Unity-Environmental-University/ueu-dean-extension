/**
 * Canvas and Salesforce identifiers.
 * Telos: Compare wire values across systems.
 * Arete: Keep user, course and enrollment IDs distinct and reject conflicting values.
 */
/** Wire IDs are strings in Salesforce and usually numbers in Canvas. */
type Id<K extends string> = string & { readonly domain: K }
export type CanvasUserId = Id<"user">
export type CanvasEnrollmentId = Id<"enrollment">
export type CanvasCourseId = Id<"course">

export function canvasId<K extends string>(value: unknown, _domain: K): Id<K> | null {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null
  if (typeof value !== "number" && typeof value !== "string") return null
  const id = String(value).trim()
  return /^[1-9]\d*$/.test(id) ? id as Id<K> : null
}

export function distinct<T>(values: T[]): T | null {
  const ids = new Set(values)
  return ids.size === 1 ? values[0] : null
}

export function readId<K extends string>(record: Record<string, unknown>, domain: K, ...keys: string[]) {
  const values = keys.map(key => record[key]).filter(x => x != null && x !== "")
  if (!values.length) return null
  const id = distinct(values.map(value => canvasId(value, domain)))
  if (!id) throw new Error("Invalid or conflicting Canvas identifiers")
  return id
}

export function courseIdFor(record: Record<string, unknown>) {
  return readId(record, "course", "Canvas_Course_ID__c", "CanvasCourseId__c", "Canvas_Course__c")
}

export function sameRecord(a: string, b: string) {
  return a === b || ((a.length === 15 && b.length === 18 || a.length === 18 && b.length === 15) && a.slice(0, 15) === b.slice(0, 15))
}
