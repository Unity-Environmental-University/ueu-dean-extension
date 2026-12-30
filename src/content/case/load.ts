import { sameRecord } from "../identity"
/**
 * load-case.ts — orchestrator for case page loading.
 *
 * Telos: drive the full case pipeline (COP → course → student →
 *   instructor) to completion, patching state incrementally so the
 *   overlay UI can render partial results as each resolution step
 *   lands rather than waiting on the whole chain.
 * Arete: every await is gated on deps.isStale() before it writes —
 *   a superseded navigation must never let a slower resolution step
 *   overwrite a newer page's state. Two calls (resolveInstructor,
 *   loadPriorCases) are deliberately unawaited fire-and-forget; each
 *   carries an inline note on why that's currently safe.
 *
 * Ties together the resolution pipeline: COP → course → student → instructor.
 * Types in case-types.ts, helpers in case-helpers.ts,
 * resolution in case-student-resolution.ts and case-course-and-instructor.ts.
 */

import { makeFieldAccessor, createDiagLog } from "../sf/resolve"
import { classifyIncident, buildCaseListQuery, mapCaseRecord, type CaseListRecord } from "./helpers"
import { resolveCanvasAndStudent, resolveInstructor } from "./course-and-instructor"
import type {
  LoadCaseDeps, CaseData, CanvasState,
  DishonestyState, GradeAppealState,
} from "./types"

// Re-export types for consumers
export type { LoadCaseDeps, CasePatch } from "./types"

// ── COP resolution ───────────────────────────────────────────────────────────

async function resolveCopToCoId(copId: string, deps: LoadCaseDeps): Promise<{
  coId: string | null
  enrollmentId: string | null
  contactId: string | null
  accountId: string | null
  preferredName: string | null
}> {
  const log = createDiagLog()
  try {
    const cop = await deps.getRecord<Record<string, unknown>>("CourseOfferingParticipant", copId)
    deps.onUpdate({ copRaw: cop })
    function reference(...fields: string[]) {
      const values = fields.map(field => cop[field]).filter(value => value != null && value !== "")
      const first = log.pick(cop, ...fields)
      if (values.some(value => !first || typeof value !== "string" && typeof value !== "number" ||
          !sameRecord(first, String(value)))) throw new Error("Participant references disagree")
      return first
    }
    const result = {
      coId: reference("CourseOfferingId", "Course_Offering__c", "CourseOfferingId__c", "hed__Course_Offering__c", "Course_Offering_ID__c", "CourseOffering__c"),
      enrollmentId: reference("Canvas_Enrollment_ID__c", "CanvasEnrollmentId__c"),
      contactId: reference("ParticipantContactId", "hed__Contact__c", "ContactId", "Contact__c"),
      accountId: reference("ParticipantAccountId", "AccountId"),
      preferredName: log.pick(cop, "Preferred_Student_Name__c", "PreferredName__c"),
    }
    log.add("cop-resolved", "participant references read")
    deps.onUpdate({ diagnostics: log })
    deps.observeFields("CourseOfferingParticipant", log)
    return result
  } catch (e) {
    const log2 = createDiagLog()
    log2.add("cop-error", String(e))
    deps.onUpdate({ diagnostics: log2 })
    return { coId: null, enrollmentId: null, contactId: null, accountId: null, preferredName: null }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function loadPriorCases(
  contactId: string,
  _currentCaseId: string,
  deps: LoadCaseDeps,
): Promise<void> {
  deps.onUpdate({ loadingPriorCases: true })
  try {
    const soql = buildCaseListQuery({ where: `ContactId = '${contactId}'` })
    const result = await deps.sfQuery<CaseListRecord>(soql)
    if (deps.isStale()) return
    deps.onUpdate({
      priorCases: result.records.map(mapCaseRecord),
      diagnostics: [{ type: "prior-cases", detail: `found ${result.records.length} prior case(s)` }],
    })
  } catch (e) {
    if (deps.isStale()) return
    deps.onUpdate({ diagnostics: [{ type: "prior-cases-error", detail: String(e) }] })
  }
  deps.onUpdate({ loadingPriorCases: false })
}

export async function loadCase(recordId: string, deps: LoadCaseDeps): Promise<void> {
  try {
    const rec = await deps.getRecord<Record<string, unknown>>("Case", recordId)
    deps.onUpdate({ caseRaw: rec })
    if (deps.isStale()) return

    const fieldMap = await deps.describeObject("Case").catch(() => null)
    if (deps.isStale()) return

    const diagnostics = createDiagLog()
    if (fieldMap) diagnostics.add("describe", `Case: ${fieldMap.size} fields`)
    const field = makeFieldAccessor(diagnostics, rec, fieldMap)

    const rawContactId = diagnostics.pick(rec, "ContactId")
    const caseData: CaseData = {
      caseNumber: field("Case Number", "CaseNumber") ?? "",
      status: field("Status", "Status") ?? "unknown",
      contactName: field("Contact Name", "Contact_Name__c") ?? "",
      contactEmail: field("Contact Email", "Contact_Email__c", "ContactEmail", "SuppliedEmail") ?? "",
      accountName: field("Account Name", "Account_Name__c", "Account.Name") ?? "",
      accountId: diagnostics.pick(rec, "AccountId") ?? null,
      contactId: rawContactId,
      type: field("Type", "Type") ?? "",
      subType: field("Sub Type", "SubType__c", "Sub_Type__c") ?? "",
      subject: field("Subject", "Subject") ?? "",
    }
    deps.onUpdate({ caseData, diagnostics })

    const copId = field("Course Offering Participant", "Course_Offering_Participant__c", "CourseOfferingParticipant__c")
    let copCoId: string | null = null
    let copContactId: string | null = null
    let copAccountId: string | null = null
    let copEnrollmentId: string | null = null
    let copPreferredName: string | null = null

    if (copId) {
      const cop = await resolveCopToCoId(copId, deps)
      if (deps.isStale()) return
      copCoId = cop.coId
      copContactId = cop.contactId
      copAccountId = cop.accountId
      copEnrollmentId = cop.enrollmentId
      copPreferredName = cop.preferredName
    }

    const caseCoId = field("Course Offering", "Course_Offering__c", "CourseOffering__c")
    const caseAccount = caseData.accountId
    if ((copId && !copAccountId && !copContactId && !copEnrollmentId) ||
        (rawContactId && copContactId && !sameRecord(rawContactId, copContactId)) ||
        (caseAccount && copAccountId && !sameRecord(caseAccount, copAccountId)) ||
        (caseCoId && copCoId && !sameRecord(caseCoId, copCoId)) ||
        (copId && !copCoId)) {
      deps.onUpdate({ loading: false, error: "Case and participant could not be reconciled. Check the student and course before proceeding." })
      return
    }
    const resolvedCoId = copCoId ?? caseCoId

    const incidentRaw = field("Incident Type", "Incident_Type__c", "Type_of_Incident__c", "Category__c")
    const assignmentName = field("Assignment", "Assignment__c", "Assignment_Name__c")

    let canvas: CanvasState | null = null

    if (resolvedCoId || incidentRaw) {
      const dishonesty: DishonestyState = {
        courseOfferingId: resolvedCoId,
        courseOfferingName: null,
        incidentType: classifyIncident(incidentRaw),
        assignmentName,
        severity: field("Severity", "Severity__c"),
        instructor: field("Instructor", "Instructor_Name__c", "Instructor__c"),
        instructorEmail: field("Instructor Email", "Instructor_Email__c"),
      }
      deps.onUpdate({ dishonesty })

      if (resolvedCoId) {
        canvas = await resolveCanvasAndStudent({
          coId: resolvedCoId,
          preferredName: copPreferredName,
          // A Case requester alone does not establish the student in a course.
          accountId: copId ? copAccountId ?? caseAccount : null,
          contactId: copId ? copContactId ?? rawContactId : null,
          enrollmentId: copEnrollmentId,
          onName: (name) => {
            if (!deps.isStale()) deps.onUpdate({ dishonesty: { ...dishonesty, courseOfferingName: name } })
          },
          canvas,
        }, deps)
      }
    }

    if (deps.isStale()) return

    const appealReason = field("Grade Appeal Reason", "Grade_Appeal_Reason__c", "GradeAppealReason__c")
    const currentGrade = field("Current Grade", "Current_Grade__c", "CurrentGrade__c")
    const changedGrade = field("Changed Grade", "Changed_Grade__c", "ChangedGrade__c")
    const decisionStatus = field("Decision Status", "Decision_Status__c", "DecisionStatus__c")

    if (appealReason || currentGrade || (copId && !canvas)) {
      const gradeAppeal: GradeAppealState = {
        courseOfferingId: resolvedCoId,
        courseOfferingName: null,
        courseOfferingParticipantId: copId,
        currentGrade,
        changedGrade,
        appealReason,
        decisionStatus,
        instructor: field("Instructor", "Instructor_Name__c", "Instructor__c"),
        instructorEmail: field("Instructor Email", "Instructor_Email__c"),
      }
      deps.onUpdate({ gradeAppeal })
    }

    if (deps.isStale()) return

    const instructorName = field("Instructor", "Instructor_Name__c", "Instructor__c")
    const instructorEmail = field("Instructor Email", "Instructor_Email__c")
    const instructorRaw = diagnostics.pick(rec, "Instructor__c", "Instructor_Name__c")
    if (instructorName || instructorEmail || instructorRaw) {
      // Only instructor fields are updated. The page token rejects late responses.
      resolveInstructor(instructorName, instructorEmail, instructorRaw, canvas?.courseId ?? null, deps)
    }

    deps.onUpdate({ loading: false })

    const resolvedContactId = resolvedCoId && !canvas?.studentId ? null : rawContactId ?? copContactId
    if (resolvedContactId) {
      loadPriorCases(resolvedContactId, recordId, deps)
    } else {
      deps.onUpdate({ diagnostics: [{ type: "prior-cases-skip", detail: "no contactId available — skipping SOQL query" }] })
    }

    deps.observeFields("Case", [])
    deps.observeCaseComplete({
      caseType: caseData.type,
      caseSubType: caseData.subType,
      diagnostics: [],
    })
  } catch (e) {
    if (deps.isStale()) return
    deps.onUpdate({ loading: false, error: e instanceof Error ? e.message : String(e) })
    console.error("[UEU] Failed to load case:", e)
  }
}
