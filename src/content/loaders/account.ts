import { readId } from "../identity"
/**
 * Load Account — integration layer for the student/instructor Account page.
 *
 * Telos: produce the data the Account view renders — the student's
 *   Canvas identity, their courses grouped by term, term-level
 *   activity. Advisors live on this page; everything they need to
 *   answer "how is this student doing across all their work" comes
 *   through here.
 * Arete: dependencies are injected (getRecord, canvasFetch, isStale),
 *   so the loader is pure async and trivially testable without a
 *   real SF or Canvas session. The diagnostic log (DiagLog) is
 *   returned to the caller, not buried inside — failures carry their
 *   own forensic trail. No state side effects: result is an
 *   AccountResult value, callers decide what to do with it.
 *
 * Fetches Account from SF, extracts Canvas_User_ID__pc, fetches courses
 * from Canvas with term and score data, returns grouped view.
 *
 * Pure async function with injected dependencies for testability.
 */

import { isCanvasAuthError } from "../../constants"
import { groupByTerm, overallLda, type CanvasCourse, type TermGroup } from "../student-courses"
import { createDiagLog, type DiagLog } from "../sf/resolve"

export interface AccountResult {
  canvasUserId: string | null
  accountName: string | null
  termGroups: TermGroup[]
  lastActivityAt: string | null
  error: string | null
  diagnostics: DiagLog
}

export interface LoadAccountDeps {
  getRecord: <T>(objectType: string, id: string) => Promise<T>
  canvasFetch: <T>(path: string) => Promise<T>
  isStale: () => boolean
}

/**
 * Load a Person Account's Canvas courses grouped by term.
 *
 * Returns AccountResult — never throws.
 */
export async function loadAccountCourses(
  accountId: string,
  deps: LoadAccountDeps,
): Promise<AccountResult> {
  const diagnostics = createDiagLog()
  const empty: AccountResult = { canvasUserId: null, accountName: null, termGroups: [], lastActivityAt: null, error: null, diagnostics }

  // 1. Fetch SF Account
  let account: Record<string, unknown>
  try {
    account = await deps.getRecord<Record<string, unknown>>("Account", accountId)
  } catch (e) {
    return { ...empty, error: `Could not load Account: ${e}` }
  }

  if (deps.isStale()) return empty

  // 2. Extract Canvas User ID
  let canvasUserId
  try { canvasUserId = readId(account, "user", "Canvas_User_ID__pc", "Canvas_User_ID__c", "CanvasUserId__c", "Canvas_ID__c") }
  catch { return { ...empty, error: "Check the Canvas identifiers on this Account." } }
  const accountName = diagnostics.pick(account, "Name")

  if (!canvasUserId) {
    return { ...empty, accountName, error: "no-canvas-id" }
  }

  if (deps.isStale()) return empty

  // 3. Fetch Canvas courses with term + score data
  let courses: CanvasCourse[]
  try {
    courses = await deps.canvasFetch<CanvasCourse[]>(
      `/api/v1/users/${canvasUserId}/courses?include[]=term&include[]=total_scores&include[]=computed_current_score&include[]=enrollments&per_page=100&state[]=available&state[]=completed`
    )
  } catch (e) {
    if (isCanvasAuthError(e)) {
      return { ...empty, canvasUserId, accountName, error: "canvas-session-required" }
    }
    const msg = e instanceof Error ? e.message : String(e)
    return { ...empty, canvasUserId, accountName, error: `Canvas error: ${msg}` }
  }

  if (deps.isStale()) return empty

  // 4. Fetch enrollments for LDA — the courses endpoint doesn't include last_activity_at
  try {
    const enrollments = await deps.canvasFetch<Array<{
      course_id: number
      last_activity_at: string | null
      type: string
    }>>(
      `/api/v1/users/${canvasUserId}/enrollments?type[]=StudentEnrollment&state[]=active&state[]=completed&include[]=last_activity&per_page=100`
    )
    // Keep activity distinct from enrollment status. No inferred role or active state.
    const latest = new Map<number, string>()
    for (const row of enrollments) {
      const date = row.last_activity_at
      if (row.type !== "StudentEnrollment" || !date || !Number.isFinite(Date.parse(date))) continue
      const previous = latest.get(row.course_id)
      if (!previous || Date.parse(date) > Date.parse(previous)) latest.set(row.course_id, date)
    }
    for (const course of courses) {
      const date = latest.get(course.id)
      if (!date) continue
      const students = course.enrollments?.filter(e => e.type === "StudentEnrollment" || e.type === "student") ?? []
      if (students.length === 1) students[0].last_activity_at ??= date
      if (!course.enrollments?.length) course.enrollments = [{
        type: "StudentEnrollment", enrollment_state: "unknown", last_activity_at: date,
        computed_current_score: null, computed_final_score: null,
        computed_current_grade: null, computed_final_grade: null,
      }]
    }
    diagnostics.add("lda-fetch", String(latest.size))
  } catch (e) {
    diagnostics.add("lda-error", `Enrollment LDA fetch failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  if (deps.isStale()) return empty

  // 5. Group by term
  const termGroups = groupByTerm(courses)
  const lastActivityAt = overallLda(termGroups)
  return { canvasUserId, accountName, termGroups, lastActivityAt, error: null, diagnostics }
}
