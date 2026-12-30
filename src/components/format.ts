import type { PriorCase } from "../content/case/types"

/** Shared formatting helpers for view components. */

export function scoreColor(score: number | null): string {
  if (score === null) return "#888"
  if (score >= 90) return "#16a34a"
  if (score >= 80) return "#65a30d"
  if (score >= 70) return "#ca8a04"
  if (score >= 60) return "#ea580c"
  return "#dc2626"
}

export function formatScore(score: number | null): string {
  if (score === null) return "—"
  return score.toFixed(1) + "%"
}

export function formatLda(iso: string | null): string {
  if (!iso) return "—"
  const date = new Date(iso)
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
}

/** Case type and subtype follow the status when the status is visible. */
export function caseTypeSuffix(item: Pick<PriorCase, "type" | "subType" | "status">) {
  const type = item.type === "Unknown" ? null : item.type
  const label = [type, item.subType].filter(Boolean).join(" · ")
  return item.status === "Unknown" ? label : " · " + label
}
