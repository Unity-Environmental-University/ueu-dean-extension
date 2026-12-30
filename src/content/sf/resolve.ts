/**
 * Field resolution — the hands of the extension.
 *
 * Telos: give every loader one shared way to pull a value off an
 *   unpredictable SF record — by describe-verified label first, by
 *   guessed field-name variants second — while recording exactly which
 *   path found it, so observer.ts can learn which variant is live.
 * Arete: a miss is logged with the same structure as a hit (field-miss
 *   / field-unknown / pick-miss), never silently swallowed — the
 *   DiagLog is a complete account of what was tried, not just what worked.
 *
 * Touches SF records and feels for field names. Returns structured results
 * so consumers (core UI, observer) can each use what they need.
 */

export interface FieldHit {
  type: "field-hit"
  label: string
  field: string
  detail: string
}

export interface PickHit {
  type: "pick-hit"
  field: string
  detail: string
}

export interface FieldMiss {
  type: "field-miss" | "field-unknown" | "pick-miss"
  detail: string
}

export interface DiagEntry {
  type: string
  detail: string
  /** Populated on field-hit and pick-hit — the API field name that matched */
  field?: string
  /** Populated on field-hit — the human label that was searched */
  label?: string
}

export type DiagLog = DiagEntry[] & {
  add(type: string, detail: string): void
  pick(record: Record<string, unknown>, ...keys: string[]): string | null
}

/** Create a diagnostic log with convenience methods */
export function createDiagLog(): DiagLog {
  const log: DiagEntry[] = []
  const dl = log as DiagLog
  dl.add = (type, detail) => { log.push({ type, detail }) }
  dl.pick = (record, ...keys) => pick(dl, record, ...keys)
  return dl
}

/** Try multiple field name variants — SF custom fields are unpredictable */
export function pick(log: DiagLog, record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = Object.hasOwn(record, k) ? record[k] : k.split(".").reduce<unknown>((value, key) =>
      value && typeof value === "object" && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key] : undefined, record)
    if (v != null && typeof v !== "object" && v !== "") {
      log.push({ type: "pick-hit", detail: `key:${k}`, field: k })
      return String(v)
    }
  }
  log.push({ type: "pick-miss", detail: `tried: ${keys.join(", ")}` })
  return null
}

/** @deprecated Use log.add(type, detail) instead */
export function diag(log: DiagLog, type: string, detail: string) {
  log.push({ type, detail })
}

/**
 * Build a field accessor for a described SObject record.
 * Looks up by human label first (exact, from describe), falls back to pick() variants.
 */
export function makeFieldAccessor(log: DiagLog, record: Record<string, unknown>, fieldMap: Map<string, { name: string }> | null) {
  return function get(label: string, ...fallbackKeys: string[]): string | null {
    if (fieldMap) {
      const info = fieldMap.get(label.toLowerCase())
      if (info) {
        const v = record[info.name]
        if (v != null && typeof v !== "object" && v !== "") {
          log.push({ type: "field-hit", detail: `"${label}" → ${info.name}`, field: info.name, label })
          return String(v)
        }
        log.push({ type: "field-miss", detail: `"${label}" → ${info.name} (present but empty)` })
      } else {
        log.push({ type: "field-unknown", detail: `"${label}" not in describe` })
      }
    }
    return pick(log, record, ...fallbackKeys)
  }
}
