/** Narrow external JSON before using fields in an identity decision or Canvas request. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

export function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}
