/**
 * Case student lookup.
 * Telos: Identify the student whose Canvas history belongs on a case.
 * Arete: Require consistent evidence before showing history or enabling actions.
 */
import { CANVAS_URL, isCanvasAuthError } from "../../constants"
import { canvasId, distinct, readId, sameRecord, type CanvasUserId } from "../identity"
import { createDiagLog } from "../sf/resolve"
import type { LoadCaseDeps, CanvasState } from "./types"

interface StudentLookup {
  preferredName?: string | null
  accountId?: string | null
  contactId?: string | null
  enrollmentId?: string | null
  canvas: CanvasState
}

type Evidence =
  | { kind: "resolved"; studentId: CanvasUserId; studentName: string | null; lastActivityAt?: string | null; pronouns?: string | null }
  | { kind: "empty" | "auth" | "conflict" | "unavailable" }

async function salesforcePerson(type: "Account" | "Contact", id: string, deps: LoadCaseDeps, relatedId?: string | null): Promise<Evidence> {
  try {
    const record = await deps.getRecord<Record<string, unknown>>(type, id)
    if (typeof record.Id === "string" && !sameRecord(id, record.Id)) return { kind: "conflict" }
    const related = type === "Account" ? record.PersonContactId : record.AccountId
    if (relatedId && typeof related === "string" && !sameRecord(relatedId, related)) return { kind: "conflict" }
    const log = createDiagLog()
    const fields = ["Canvas_User_ID__c", "CanvasUserId__c", "Canvas_ID__c"]
    if (type === "Account") fields.push("Canvas_User_ID__pc", "Canvas_User__c")
    const studentId = readId(record, "user", ...fields)
    if (!studentId) return { kind: "empty" }
    const studentName = log.pick(record, "Name")
    const pronouns = type === "Account" ? log.pick(record, "PersonPronouns", "Pronouns__c", "Preferred_Pronouns__c") : null
    deps.observeFields(type, log)
    return { kind: "resolved", studentId, studentName, pronouns }
  } catch {
    return { kind: "unavailable" }
  }
}

export function resolveStudentFromContact(id: string, deps: LoadCaseDeps) {
  return salesforcePerson("Contact", id, deps)
}

interface Enrollment {
  id: number
  course_id: number
  type: string
  user_id: number
  user?: { id?: number; name?: string }
  last_activity_at?: string | null
}

export async function resolveStudentFromEnrollment(
  id: string, canvas: CanvasState, deps: LoadCaseDeps,
): Promise<Evidence> {
  const course = canvasId(canvas.courseId, "course")
  const enrollment = canvasId(id, "enrollment")
  if (!course || !enrollment) return { kind: "conflict" }
  try {
    // Canvas course enrollment lists do not reliably filter by enrollment ID.
    const rows = await deps.canvasFetch<Enrollment[]>(
      `/api/v1/courses/${course}/enrollments?type[]=StudentEnrollment&state[]=active&state[]=inactive&state[]=completed&per_page=100`
    )
    const matches = rows.filter(row => canvasId(row.id, "enrollment") === enrollment)
    if (!matches.length) return { kind: "empty" }
    const [row] = matches
    const studentId = canvasId(row.user_id, "user")
    if (matches.length !== 1 || !studentId || row.type !== "StudentEnrollment" ||
        canvasId(row.course_id, "course") !== course ||
        (row.user?.id != null && canvasId(row.user.id, "user") !== studentId)) return { kind: "conflict" }
    return { kind: "resolved", studentId, studentName: row.user?.name ?? null, lastActivityAt: row.last_activity_at }
  } catch (error) {
    return { kind: isCanvasAuthError(error) ? "auth" : "unavailable" }
  }
}

/** Collect all declared evidence before publishing any actionable identity. */
export async function resolveStudent(opts: StudentLookup, deps: LoadCaseDeps): Promise<CanvasState | null> {
  const fail = (reason: string) => {
    if (!deps.isStale()) deps.onUpdate({
      loadingStudent: false,
      studentError: reason === "auth" ? "canvas-session-required" : "Student identity could not be confirmed — " + reason,
      diagnostics: [{ type: "student-unresolved", detail: reason }],
    })
    return null
  }
  try {
    deps.onUpdate({ loadingStudent: true, studentError: null })
    const evidence: Evidence[] = []
    if (opts.enrollmentId) {
      const row = await resolveStudentFromEnrollment(opts.enrollmentId, opts.canvas, deps)
      if (row.kind === "auth") return fail("auth")
      if (row.kind !== "resolved") return fail(row.kind === "empty" ? "enrollment missing" : "enrollment " + row.kind)
      evidence.push(row)
    }
    if (opts.contactId && !deps.isStale()) evidence.push(await salesforcePerson("Contact", opts.contactId, deps, opts.accountId))
    if (opts.accountId && !deps.isStale()) evidence.push(await salesforcePerson("Account", opts.accountId, deps, opts.contactId))
    if (deps.isStale()) return null
    if (evidence.some(e => e.kind === "conflict")) return fail("record conflict")
    if (evidence.some(e => e.kind === "unavailable")) return fail("lookup unavailable")
    // An enrollment proves its own user, never the identity of a separate Case requester.
    if (evidence.some(e => e.kind === "empty")) return fail("missing Salesforce Canvas User ID")
    const people = evidence.filter(e => e.kind === "resolved")
    const studentId = distinct(people.map(e => e.studentId))
    if (!studentId) return fail(people.length ? "conflicting Canvas IDs" : "missing Canvas ID")
    const canvas = {
      ...opts.canvas, studentId,
      studentName: people.find(p => p.studentName)?.studentName ?? null,
      studentPronouns: people.find(p => p.pronouns)?.pronouns ?? null,
      lastActivityAt: people[0].lastActivityAt ?? null,
      enrollmentUrl: opts.enrollmentId ? `${CANVAS_URL}/courses/${opts.canvas.courseId}/enrollments/${opts.enrollmentId}` : null,
    }
    deps.onUpdate({ canvas, loadingStudent: false })
    return canvas
  } catch {
    return fail("lookup failed unexpectedly")
  }
}
