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
  const entries: DiagEntry[] = []
  const methods: Pick<DiagLog, "add" | "pick"> = {
    add(type, detail) { entries.push({ type, detail }) },
    pick(record, ...keys) { return pick(log, record, ...keys) },
  }
  const log = Object.assign(entries, methods)
  return log
}

function fieldValue(record: Record<string, unknown>, key: string): unknown {
  if (Object.hasOwn(record, key)) return record[key]
  let value: unknown = record
  for (const part of key.split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, part)) return undefined
    value = Reflect.get(value, part)
  }
  return value
}

/** Try multiple field name variants — SF custom fields are unpredictable */
export function pick(log: DiagLog, record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = fieldValue(record, key)
    if (value != null && typeof value !== "object" && value !== "") {
      log.push({ type: "pick-hit", detail: `key:${key}`, field: key })
      return String(value)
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
        const value = record[info.name]
        if (value != null && typeof value !== "object" && value !== "") {
          log.push({ type: "field-hit", detail: `"${label}" → ${info.name}`, field: info.name, label })
          return String(value)
        }
        log.push({ type: "field-miss", detail: `"${label}" → ${info.name} (present but empty)` })
      } else {
        log.push({ type: "field-unknown", detail: `"${label}" not in describe` })
      }
    }
    return pick(log, record, ...fallbackKeys)
  }
}
