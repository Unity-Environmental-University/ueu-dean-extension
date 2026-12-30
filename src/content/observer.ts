/**
 * Field lookup observations.
 * Telos: Record which Salesforce field names resolved during a lookup.
 * Arete: Keep observation failures from interrupting the case view.
 */
import browser from "webextension-polyfill"
import type { DiagEntry } from "./sf/resolve"

function rhizomeObserve(obs: {
  subject: string; predicate: string; object: string
  confidence?: number; phase?: "volatile" | "fluid" | "salt"; note?: string
}) {
  browser.runtime.sendMessage({ type: "rhizome-observe", ...obs }).catch(() => {})
}

/** Emit field-resolution edges from structured DiagEntry hits */
export function observeFields(objectType: string, log: DiagEntry[]) {
  for (const entry of log) {
    if (entry.type === "field-hit" && entry.field) {
      rhizomeObserve({
        subject: `sf-schema:unity/${objectType}`,
        predicate: "field-resolved",
        object: entry.field,
        confidence: 1.0,
        phase: "fluid",
        note: entry.label ? `label="${entry.label}"` : undefined,
      })
    }
    if (entry.type === "pick-hit" && entry.field) {
      rhizomeObserve({
        subject: `sf-schema:unity/${objectType}`,
        predicate: "field-resolved",
        object: entry.field,
        confidence: 0.7,
        phase: "fluid",
        note: "pick-fallback",
      })
    }
  }
}

/** Emit case-level observations after a case is fully loaded */
export function observeCaseComplete(opts: {
  caseType: string
  caseSubType: string | null
  diagnostics: DiagEntry[]
}) {
  // sis_user_id success signal
  if (opts.diagnostics.some(d => d.type === "student-lookup-path" && d.detail.startsWith("sis_user_id resolved:"))) {
    rhizomeObserve({ subject: "sf-schema:unity/COP", predicate: "sis-lookup-succeeded", object: "canvas", confidence: 1.0, phase: "fluid" })
  }

  // Case type pattern (no student identity — just the shape)
  rhizomeObserve({
    subject: `sf-case-type:${opts.caseType}`,
    predicate: "observed-in",
    object: `sf-org:unity`,
    confidence: 0.8,
    phase: "fluid",
    note: opts.caseSubType ?? undefined,
  })
}
