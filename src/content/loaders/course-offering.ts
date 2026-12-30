/**
 * Course offering roster.
 * Telos: Join Canvas grades to Salesforce participants by Canvas User ID.
 * Arete: Withhold ambiguous matches and report incomplete data to the dean.
 */
import { CANVAS_URL, isCanvasAuthError } from "../../constants"
import { createDiagLog, type DiagLog } from "../sf/resolve"
import type { Participant } from "../sf/participants"
import { canvasId, courseIdFor, distinct, type CanvasCourseId, type CanvasUserId, type CanvasEnrollmentId } from "../identity"
import { cleanTermName } from "../sf/utils"

export interface LoadCourseOfferingDeps {
  getRecord: <T>(objectType: string, id: string) => Promise<T>
  participants: (offering: string) => Promise<Participant[]>
  canvasFetch: <T>(path: string) => Promise<T>
  isStale: () => boolean
}

export interface EnrolledStudent {
  contactId: string | null
  accountId: string | null
  name: string
  email: string | null
  canvasUserId: CanvasUserId | null
  /** From Canvas roster */
  currentScore: number | null
  currentGrade: string | null
  lastActivityAt: string | null
  enrollmentState: string | null
}

export interface CourseOfferingResult {
  offeringId: string
  offeringName: string | null
  canvasCourseId: CanvasCourseId | null
  canvasCourseUrl: string | null
  termName: string | null
  instructorName: string | null
  instructorCanvasId: string | null
  students: EnrolledStudent[]
  error: string | null
  diagnostics: DiagLog
  /** Raw CO record for field name dump */
  coRaw: Record<string, unknown> | null
}

interface CanvasEnrollmentEntry {
  id: number
  course_id: number
  type: string
  user_id: number
  user: { id?: number; name: string; login_id?: string }
  grades?: {
    current_score: number | null
    current_grade: string | null
  }
  last_activity_at: string | null
  enrollment_state: string
}

/** A missing or contradictory owner makes this enrollment unsafe to join for any student. */
function enrollmentOwners() {
  const owners = new Map<CanvasEnrollmentId, CanvasUserId | null>()
  return {
    claim(raw: unknown, user: CanvasUserId | null) {
      const id = canvasId(raw, "enrollment")
      if (!id) return
      const previous = owners.get(id)
      owners.set(id, previous === undefined || previous === user ? user : null)
    },
    disputed(row: CanvasEnrollmentEntry) {
      const id = canvasId(row.id, "enrollment")
      return !id || owners.get(id) === null
    },
  }
}

function matchRoster(candidates: Participant[], rows: CanvasEnrollmentEntry[]) {
  const contact = distinct(candidates.map(row => row.ParticipantContactId))
  const account = distinct(candidates.map(row => row.Contact.AccountId ?? null))
  const expected: (CanvasEnrollmentId | null)[] = candidates.map(row => row.Canvas_Enrollment_ID__c)
    .filter(id => id != null && id !== "")
    .map(id => canvasId(id, "enrollment"))
  const matches = expected.length ? rows.filter(row => {
    const id = canvasId(row.id, "enrollment")
    return id && expected.includes(id)
  }) : rows
  const selected = matches.length === 1 ? matches[0] : null
  const conflictingContacts = candidates.length > 0 && !contact
  const conflictingEnrollments = expected.includes(null) || new Set(expected).size > 1 || !selected
  return { contact, account, selected, conflict: conflictingContacts || conflictingEnrollments }
}

export async function loadCourseOffering(
  recordId: string,
  deps: LoadCourseOfferingDeps,
): Promise<CourseOfferingResult> {
  const diagnostics = createDiagLog()
  const empty: CourseOfferingResult = {
    offeringId: recordId,
    offeringName: null,
    canvasCourseId: null,
    canvasCourseUrl: null,
    termName: null,
    instructorName: null,
    instructorCanvasId: null,
    students: [],
    error: null,
    diagnostics,
    coRaw: null,
  }

  // 1. Fetch the CourseOffering record
  let co: Record<string, unknown>
  try {
    co = await deps.getRecord<Record<string, unknown>>("CourseOffering", recordId)
  } catch (e) {
    return { ...empty, error: `Could not load Course Offering: ${e}` }
  }

  if (deps.isStale()) return empty

  const offeringName = diagnostics.pick(co, "Name")
  let canvasCourseId
  try { canvasCourseId = courseIdFor(co) }
  catch { return { ...empty, offeringName, error: "Check the Canvas course ID on this offering." } }
  const termName = cleanTermName(
    diagnostics.pick(co, "Academic_Term_Display_Name__c", "hed__Term__r.Name", "Term_Name__c")
  )
  const instructorName = diagnostics.pick(co, "Instructor_Name__c", "Instructor__c", "User_Primary_Faculty__c")
  const canvasCourseUrl = canvasCourseId
    ? `${CANVAS_URL}/courses/${canvasCourseId}`
    : null

  if (deps.isStale()) return empty

  const warnings: string[] = []
  let participants: Participant[] | null = null
  try {
    participants = await deps.participants(recordId)
    diagnostics.add("co-enrollment-soql", String(participants.length))
    if (!participants.length) warnings.push("Salesforce returned no participants.")
  } catch {
    warnings.push("Salesforce roster unavailable or incomplete. Student links are disabled.")
    diagnostics.add("co-enrollment-error", "unavailable")
  }
  if (deps.isStale()) return empty

  const owners = enrollmentOwners()
  const byUser = new Map<CanvasUserId, Participant[]>()
  let missing = 0
  for (const row of participants ?? []) {
    const id = canvasId(row.Contact.Canvas_User_ID__c, "user")
    owners.claim(row.Canvas_Enrollment_ID__c, id)
    if (!id) {
      missing++
      diagnostics.add("missing-canvas-id", "no Canvas_User_ID__c")
    } else byUser.set(id, [...(byUser.get(id) ?? []), row])
  }
  if (missing) warnings.push(missing + " Salesforce participants lack a usable Canvas User ID.")

  const roster = new Map<CanvasUserId, CanvasEnrollmentEntry[]>()
  if (canvasCourseId) {
    try {
      const rows = await deps.canvasFetch<CanvasEnrollmentEntry[]>(
        `/api/v1/courses/${canvasCourseId}/enrollments?type[]=StudentEnrollment&state[]=active&state[]=completed&include[]=grades&include[]=last_activity&per_page=100`)
      for (const row of rows) {
        const user = canvasId(row.user_id, "user")
        if (!user || row.type !== "StudentEnrollment" || canvasId(row.course_id, "course") !== canvasCourseId ||
          (row.user?.id != null && canvasId(row.user.id, "user") !== user)) throw new Error("Invalid enrollment")
        owners.claim(row.id, user)
        roster.set(user, [...(roster.get(user) ?? []), row])
      }
      diagnostics.add("canvas-roster", String(roster.size))
      if (!roster.size) warnings.push("Canvas returned no active or completed students.")
    } catch (error) {
      if (isCanvasAuthError(error)) return { ...empty, offeringName, canvasCourseId, canvasCourseUrl, termName, instructorName, error: "canvas-session-required" }
      roster.clear()
      diagnostics.add("canvas-roster-error", "unavailable")
      warnings.push("Canvas roster unavailable or incomplete.")
    }
  }
  if (deps.isStale()) return empty

  const students: EnrolledStudent[] = []
  let unmatched = 0, ambiguous = 0, unlinked = 0
  for (const [user, rows] of roster) {
    const candidates = byUser.get(user) ?? []
    const match = matchRoster(candidates, rows)
    const { contact, account, selected } = match
    const conflict = match.conflict || rows.some(owners.disputed)
    if (conflict) {
      ambiguous++
      diagnostics.add("student-ambiguous", "conflicting contacts or enrollments")
    } else if (!contact && participants?.length) {
      unmatched++
      diagnostics.add("student-id-mismatch", "no matching contact")
    } else if (contact && !account) unlinked++
    students.push({
      contactId: conflict ? null : contact,
      accountId: conflict || !contact ? null : account,
      name: selected?.user?.name ?? distinct(rows.map(row => row.user?.name)) ?? "Unknown",
      email: selected?.user?.login_id ?? null,
      canvasUserId: user,
      currentScore: conflict ? null : selected?.grades?.current_score ?? null,
      currentGrade: conflict ? null : selected?.grades?.current_grade ?? null,
      lastActivityAt: conflict ? null : selected?.last_activity_at ?? null,
      enrollmentState: conflict ? null : selected?.enrollment_state ?? null,
    })
  }
  if (ambiguous) warnings.push(ambiguous + " conflicting contacts or enrollments. Links and scores withheld.")
  if (unmatched) warnings.push(missing
    ? unmatched + " Canvas student(s) could not be linked while Salesforce IDs are missing."
    : "Roster mismatch: " + unmatched + " Canvas student(s) have no matching Salesforce Contact.")
  if (unlinked) warnings.push(unlinked + " matched contacts have no verified student Account link.")
  if (!roster.size) {
    for (const row of participants ?? []) students.push({
      contactId: row.ParticipantContactId, accountId: null, name: row.Contact.Name ?? "Unknown",
      email: null, canvasUserId: null, currentScore: null, currentGrade: null, lastActivityAt: null, enrollmentState: null,
    })
  }

  return {
    offeringId: recordId,
    offeringName,
    canvasCourseId,
    canvasCourseUrl,
    termName,
    instructorName,
    instructorCanvasId: null, // resolved separately if needed
    students,
    error: warnings.join(" ") || null,
    diagnostics,
    coRaw: co,
  }
}
