import type { DiagEntry } from "../content/sf/resolve"

const events = [
  "co-enrollment-error", "co-enrollment-soql", "canvas-roster-error",
  "canvas-roster", "student-id-mismatch", "student-unresolved", "student-ambiguous",
  "missing-canvas-id", "field-miss", "field-unknown", "pick-miss", "lda-error",
] as const

/** Only fixed event names and counts cross the clipboard/support boundary. */
export function diagnostic(entries: DiagEntry[], rows: number, failed: boolean) {
  const build = typeof __BUILD_HASH__ === "undefined" ? "test" : __BUILD_HASH__
  return [
    "Dean Tools " + build,
    "Error present: " + failed,
    "Displayed rows: " + rows,
    ...events.map(type => type + ": " + entries.filter(entry => entry.type === type).length),
  ].join("\n")
}
