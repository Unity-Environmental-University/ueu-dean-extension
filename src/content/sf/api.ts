/**
 * Salesforce REST service client — routes calls through the background script.
 *
 * Telos: give content-script code a same-shaped async API (getRecord,
 *   sfQuery, describeObject, fieldByLabel) for talking to Salesforce,
 *   while the actual cross-origin fetch and cookie auth happen in the
 *   background script where they're permitted to.
 * Arete: fieldByLabel never guesses — an unmatched label returns null,
 *   not a best-effort nearest field, so callers can distinguish "field
 *   doesn't exist" from "field exists but was misspelled here."
 *
 * The API lives on *.my.salesforce.com while Lightning UI is on
 * *.lightning.force.com. The background script handles the cross-origin
 * fetch and cookie-based auth.
 */

import browser from "webextension-polyfill"

function getSfHost(): string {
  return window.location.host
}

async function sfFetch<T>(path: string): Promise<T> {
  let result: any
  try {
    result = await browser.runtime.sendMessage({
      type: "sf-api",
      sfHost: getSfHost(),
      path,
    })
  } catch (e) {
    if (String(e).includes("Extension context invalidated")) {
      throw new Error("Extension was reloaded — please refresh this page")
    }
    throw e
  }

  if (result?.error) throw new Error(result.error)
  return result as T
}

/** Fetch a single SObject record by type and ID */
export async function getRecord<T = Record<string, unknown>>(
  objectType: string,
  id: string,
): Promise<T> {
  return sfFetch<T>(`/sobjects/${objectType}/${id}`)
}

export interface FieldInfo {
  referenceTo?: string[]
  name: string       // API name e.g. "Course_Offering__c"
  label: string      // Human label e.g. "Course Offering"
  type: string
}

/** Per-session describe cache — avoids re-fetching within a page load */
const describeCache = new Map<string, Map<string, FieldInfo>>()

/**
 * Fetch the field map for an SObject type.
 * Returns a Map from lowercased label → FieldInfo.
 * Cached per object type for the lifetime of the page.
 */
export async function describeObject(objectType: string): Promise<Map<string, FieldInfo>> {
  if (describeCache.has(objectType)) return describeCache.get(objectType)!

  const result = await sfFetch<{ fields: FieldInfo[] }>(`/sobjects/${objectType}/describe`)
  const map = new Map<string, FieldInfo>()
  const ambiguous = new Set<string>()
  for (const field of result.fields) {
    const label = field.label.toLowerCase()
    if (map.has(label)) ambiguous.add(label)
    map.set(label, field)
  }
  for (const label of ambiguous) map.delete(label)
  for (const field of result.fields) map.set(field.name.toLowerCase(), field)
  describeCache.set(objectType, map)
  return map
}

/**
 * Look up the API field name by label (case-insensitive).
 * Returns null if not found — never guesses.
 */
export async function fieldByLabel(objectType: string, label: string): Promise<string | null> {
  const map = await describeObject(objectType)
  return map.get(label.toLowerCase())?.name ?? null
}

export interface SoqlResult<T = Record<string, unknown>> {
  totalSize: number
  done: boolean
  nextRecordsUrl?: string
  records: T[]
}

/** Run a SOQL query via the Salesforce API */
export async function sfQuery<T = Record<string, unknown>>(
  soql: string, stale = () => false,
): Promise<SoqlResult<T>> {
  let path = `/query?q=${encodeURIComponent(soql)}`
  const records: T[] = []
  for (let page = 0; page < 100 && !stale(); page++) {
    const result = await sfFetch<SoqlResult<T>>(path)
    records.push(...result.records)
    if (result.done && result.totalSize === records.length) return { ...result, records }
    const continuation = result.nextRecordsUrl?.match(/^\/services\/data\/v[0-9.]+(\/query\/[a-zA-Z0-9_-]+)$/)
    if (result.done || !continuation) break
    path = continuation[1]
  }
  throw new Error("Incomplete Salesforce result")
}

/** Parse a Lightning URL into object type + record ID */
/** Map Salesforce API object names to simplified internal names used by routing */
const OBJECT_TYPE_MAP: Record<string, string> = {
  "hed__Course_Offering__c": "CourseOffering",
  "hed__Term__c": "Term",
}

export function parseRecordUrl(
  pathname: string,
): { objectType: string; recordId: string } | null {
  const match = pathname.match(/\/lightning\/r\/([^/]+)\/([a-zA-Z0-9]+)\/view/)
  if (!match) return null
  const rawType = match[1]
  return { objectType: OBJECT_TYPE_MAP[rawType] ?? rawType, recordId: match[2] }
}
