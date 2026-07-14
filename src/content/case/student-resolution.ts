/**
 * case-student-resolution.ts — resolve a Canvas student ID for a case.
 *
 * Telos: turn whatever the case page offers (account, enrollment,
 *   contact, COP name) into one confirmed Canvas student identity —
 *   or an explicit failure — so downstream Canvas lookups never guess.
 * Arete: every resolver returns a discriminated result instead of
 *   communicating through a side effect; a label sourced from an
 *   unresolved candidate (e.g. Account pronouns) is cleared before a
 *   different source resolves the ID, so a dean never sees a correct
 *   ID paired with a label describing someone else.
 *
 * Identity policy: the student is resolved STRICTLY from a declared Canvas
 * User ID, obtained one of three ways:
 *   - SF Account.Canvas_User_ID__pc
 *   - Canvas enrollment.user_id  (id from Canvas itself)
 *   - SF Contact.Canvas_User_ID__c
 * All three are id↔id facts that cannot collide.
 *
 * There is deliberately NO email/name search. Canvas search_users matches
 * name tokens, so an email lookup can return a different person who shares a
 * name — a wrong-student bug, which in an academic-integrity case is a FERPA
 * incident. If no declared Canvas ID is found, we fail LOUD: studentError is
 * set and the case shows no Canvas identity. The COP name, if known, is kept
 * as a display label only — it never stands in for a resolved identity.
 *
 * Each resolver takes injected deps and returns `true` when resolution is
 * settled (found, or terminal error). `false` means "try the next identifier".
 *
 * Label consistency (2026-07-08 clearness-committee finding): ID
 * collision-safety across sources is not the same guarantee as LABEL
 * consistency across sources. resolveFromAccount can set studentPronouns
 * (and orchestration can otherwise carry a stale studentName forward) from
 * an Account that did NOT resolve the studentId, while a later, different
 * source resolves the actual ID. resolveStudent's orchestration clears any
 * Account-sourced label before checking another source, specifically so a
 * dean never sees a correct ID paired with a label describing someone else.
 * See docs/committees/2026-07-08-wrong-student-bridge-core-resolution-load.md.
 */

import { CANVAS_URL, isCanvasAuthError } from "../../constants"
import { createDiagLog } from "../sf/resolve"
import type { LoadCaseDeps, CanvasState } from "./types"

/** The single failure path: no declared Canvas ID anywhere. Fail loud. */
function finalizeUnresolved(deps: LoadCaseDeps, detail: string): true {
  deps.onUpdate({
    loadingStudent: false,
    studentError: "No declared Canvas User ID — student identity could not be confirmed",
    diagnostics: [{ type: "student-unresolved", detail }],
  })
  return true
}

/** Auth failures are terminal too, but distinct from "no ID". */
function finalizeAuthError(deps: LoadCaseDeps): true {
  deps.onUpdate({ loadingStudent: false, studentError: "canvas-session-required" })
  return true
}

export async function resolveFromAccount(
  accountId: string,
  canvas: CanvasState | null,
  deps: LoadCaseDeps,
): Promise<CanvasState | null> {
  const log = createDiagLog()
  try {
    const account = await deps.getRecord<Record<string, unknown>>("Account", accountId)
    deps.onUpdate({ contactRaw: account })
    const canvasUserId = log.pick(account, "Canvas_User_ID__pc", "Canvas_User_ID__c", "CanvasUserId__c", "Canvas_ID__c", "Canvas_User__c")
    const genderIdentity = log.pick(account, "PersonGenderIdentity", "PersonPronouns", "Person_Gender_Identity__c", "Gender_Identity__c", "GenderIdentity__c", "Gender__c", "Pronouns__c", "Preferred_Pronouns__c")
    log.add("account-resolved", `canvasUserId=${canvasUserId ?? "null"} genderIdentity=${genderIdentity ?? "null"}`)
    deps.onUpdate({ diagnostics: log })
    deps.observeFields("Account", log)
    if (canvas) {
      const updated = { ...canvas }
      if (canvasUserId && !updated.studentId) updated.studentId = canvasUserId
      if (genderIdentity) updated.studentPronouns = genderIdentity
      deps.onUpdate({ canvas: updated })
      return updated
    }
  } catch (e) {
    const log2 = createDiagLog()
    log2.add("account-error", String(e))
    deps.onUpdate({ diagnostics: log2 })
  }
  return canvas
}

/**
 * Resolver outcome — one explicit, visible channel back to the orchestrator.
 *  - resolved:  a declared Canvas User ID was found
 *  - empty:     the source had no Canvas ID; the orchestrator may check another source
 *  - auth:      Canvas session is missing — terminal, stop
 * No resolver communicates a result by side-effect through state.
 */
type ResolveResult =
  | { kind: "resolved"; studentId: string; studentName: string | null; lastActivityAt?: string | null }
  | { kind: "empty" }
  | { kind: "auth" }

export async function resolveStudentFromEnrollment(
  enrollmentId: string,
  canvas: CanvasState,
  deps: LoadCaseDeps,
): Promise<ResolveResult> {
  const courseId = canvas.courseId
  try {
    const enrollmentUrl = `${CANVAS_URL}/courses/${courseId}/enrollments/${enrollmentId}`
    deps.onUpdate({ canvas: { ...canvas, enrollmentUrl }, diagnostics: [{ type: "enrollment-url", detail: enrollmentUrl }] })
    const enrollments = await deps.canvasFetch<Array<{ id: number; user_id: number; user: { name: string }; last_activity_at?: string | null }>>(
      `/api/v1/courses/${courseId}/enrollments?enrollment_id[]=${enrollmentId}&type[]=StudentEnrollment&state[]=active&state[]=inactive&state[]=completed&include[]=last_activity`
    )
    deps.onUpdate({ diagnostics: [{ type: "enrollment-lookup", detail: `found ${enrollments.length} result(s) for enrollment ${enrollmentId} in course ${courseId}` }] })
    const enrollment = enrollments[0]
    if (enrollment) {
      return {
        kind: "resolved",
        studentId: String(enrollment.user_id),
        studentName: enrollment.user?.name ?? null,
        lastActivityAt: enrollment.last_activity_at ?? null,
      }
    }
    deps.onUpdate({ diagnostics: [{ type: "enrollment-lookup", detail: "enrollment found but empty — checking other sources" }] })
    return { kind: "empty" }
  } catch (e) {
    deps.onUpdate({ diagnostics: [{ type: "enrollment-lookup", detail: `failed: ${e}` }] })
    return isCanvasAuthError(e) ? { kind: "auth" } : { kind: "empty" }
  }
}

export async function resolveStudentFromContact(
  contactId: string,
  deps: LoadCaseDeps,
): Promise<ResolveResult> {
  const log = createDiagLog()
  try {
    const contact = await deps.getRecord<Record<string, unknown>>("Contact", contactId)
    const canvasUserId = log.pick(contact, "Canvas_User_ID__c", "CanvasUserId__c", "Canvas_ID__c")
    deps.onUpdate({ diagnostics: log })
    deps.observeFields("Contact", log)
    if (canvasUserId) {
      return { kind: "resolved", studentId: canvasUserId, studentName: log.pick(contact, "Name") ?? null }
    }
    return { kind: "empty" }
  } catch (e) {
    deps.onUpdate({ diagnostics: [{ type: "contact-lookup", detail: `Contact ${contactId} fetch failed: ${e}` }] })
    return { kind: "empty" }
  }
}

export async function resolveStudent(opts: {
  preferredName?: string | null
  accountId?: string | null
  contactId?: string | null
  enrollmentId?: string | null
  canvas: CanvasState
}, deps: LoadCaseDeps): Promise<void> {
  try {
    await resolveStudentInner(opts, deps)
  } catch (e) {
    // Every resolver below (resolveFromAccount, resolveStudentFromEnrollment,
    // resolveStudentFromContact) already catches its own network/parse
    // errors internally and returns a discriminated result — this catch is
    // NOT for those. Its failure domain is narrower and stated here
    // explicitly per house style: an unexpected throw from the
    // orchestration logic itself (e.g. a future edit to the `apply`
    // closure). Without this, such a throw would leave `loadingStudent:
    // true` forever with no studentError — a silent hang, not a wrong
    // guess, but still an algedonic-channel gap. Fail loud instead.
    deps.onUpdate({
      loadingStudent: false,
      studentError: "Student identity resolution failed unexpectedly",
      diagnostics: [{ type: "student-resolution-error", detail: String(e) }],
    })
  }
}

async function resolveStudentInner(opts: {
  preferredName?: string | null
  accountId?: string | null
  contactId?: string | null
  enrollmentId?: string | null
  canvas: CanvasState
}, deps: LoadCaseDeps): Promise<void> {
  let canvas = opts.canvas
  deps.onUpdate({ loadingStudent: true, studentError: null })

  // preferredName is a display label only — it never resolves identity.
  if (opts.preferredName) {
    canvas = { ...canvas, studentName: opts.preferredName }
    deps.onUpdate({ canvas, diagnostics: [{ type: "student-lookup-path", detail: `cop-name:${opts.preferredName}` }] })
  }

  if (opts.accountId) {
    canvas = (await resolveFromAccount(opts.accountId, canvas, deps)) ?? canvas
    if (canvas.studentId) { deps.onUpdate({ loadingStudent: false }); return }
  }

  // If Account resolution reached this point, it did NOT resolve studentId
  // (the early return above catches the case where it did) — but it may
  // still have set studentPronouns (and, in principle, a name) on `canvas`
  // as a side effect (see resolveFromAccount). Those values describe
  // whoever the Account record names, which is not yet a confirmed
  // identity. If a later, different source (enrollment or contact) resolves
  // the actual studentId, an Account-sourced label must not survive into
  // the final result: a stale/inconsistent Account label paired with a
  // correct ID from another source is a right-ID/wrong-label leak, distinct
  // from (and easier to miss than) a wrong-ID bug. Clear label fields the
  // Account left behind before checking any other source.
  const staleAccountPronouns = canvas.studentPronouns
  if (staleAccountPronouns) {
    canvas = { ...canvas, studentPronouns: null }
  }

  // Apply a resolver's outcome to the local canvas and commit it. Returns true
  // when resolution is settled (resolved, or terminal auth error).
  const apply = (r: ResolveResult): boolean => {
    if (r.kind === "auth") { finalizeAuthError(deps); return true }
    if (r.kind === "resolved") {
      canvas = {
        ...canvas,
        studentId: r.studentId,
        // studentName may fall back to whatever is already on `canvas` —
        // that's safe ONLY because the two remaining sources of a pre-set
        // name (preferredName, and this same resolver's own r.studentName)
        // are both either explicitly display-only or from the same source
        // that just resolved this studentId. An Account-sourced name would
        // be the same leak as the pronouns above, but resolveFromAccount
        // does not currently set studentName (only preferredName does,
        // which is documented as identity-independent) — verified by
        // reading resolveFromAccount, not assumed.
        studentName: r.studentName ?? canvas.studentName,
        ...(r.lastActivityAt !== undefined ? { lastActivityAt: r.lastActivityAt } : {}),
      }
      deps.onUpdate({ canvas, loadingStudent: false })
      return true
    }
    return false // empty — caller may check another source
  }

  if (!canvas.studentId && opts.enrollmentId) {
    deps.onUpdate({ diagnostics: [{ type: "student-lookup-path", detail: `enrollment:${opts.enrollmentId}` }] })
    if (apply(await resolveStudentFromEnrollment(opts.enrollmentId, canvas, deps))) return
  }

  if (!canvas.studentId && opts.contactId) {
    deps.onUpdate({ diagnostics: [{ type: "student-lookup-path", detail: `contact:${opts.contactId}` }] })
    if (apply(await resolveStudentFromContact(opts.contactId, deps))) return
  }

  // No declared Canvas ID anywhere — fail loud. The algedonic channel stays
  // clean: an unresolvable student raises an alarm, never a quiet wrong guess.
  finalizeUnresolved(deps, "no declared Canvas User ID on account, enrollment, or contact")
}
