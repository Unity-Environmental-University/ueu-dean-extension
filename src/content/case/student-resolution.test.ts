// @vitest-environment node
import { describe, it, expect } from "vitest"
import fc from "fast-check"
import {
  resolveStudentFromEnrollment,
  resolveStudentFromContact,
  resolveStudent,
} from "./student-resolution"
import { makeTestCaseDeps } from "../../test-utils"
import type { CanvasState } from "./types"

function baseCanvas(courseId = "100"): CanvasState {
  return {
    courseId,
    url: `https://unity.instructure.com/courses/${courseId}`,
    enrollmentUrl: null,
    studentId: null,
    studentName: null,
  }
}

// ── Account evidence ───────────────────────────────────────────────────────

describe("Account evidence", () => {
  it("prop: account with Canvas_User_ID__pc sets studentId", async () => {
    await fc.assert(fc.asyncProperty(
      fc.stringMatching(/^[1-9][0-9]{0,9}$/),
      async (canvasId) => {
        const { deps } = makeTestCaseDeps({
          records: { Account: { Canvas_User_ID__pc: canvasId, Name: "Test" } },
        })
        const result = await resolveStudent({accountId:"001TEST",canvas:baseCanvas()}, deps)
        expect(result?.studentId).toBe(canvasId)
      }
    ), { numRuns: 20 })
  })

  it("prop: account with PersonPronouns sets studentPronouns", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("she/her", "he/him", "they/them"),
      async (pronouns) => {
        const { deps } = makeTestCaseDeps({
          records: { Account: { Canvas_User_ID__pc: "123", PersonPronouns: pronouns } },
        })
        const result = await resolveStudent({accountId:"001TEST",canvas:baseCanvas()}, deps)
        expect(result?.studentPronouns).toBe(pronouns)
      }
    ), { numRuns: 5 })
  })

  it("account without Canvas ID withholds identity", async () => {
    const { deps } = makeTestCaseDeps({ records: { Account: { Name: "No Canvas" } } })
    const result = await resolveStudent({accountId:"001TEST",canvas:baseCanvas()}, deps)
    expect(result).toBeNull()
  })

  it("account fetch error withholds identity, does not throw", async () => {
    const { deps } = makeTestCaseDeps()
    deps.getRecord = async () => { throw new Error("network error") }
    const result = await resolveStudent({accountId:"001TEST",canvas:baseCanvas()}, deps)
    expect(result).toBeNull()
  })
})

// ── resolveStudentFromEnrollment ─────────────────────────────────────────────

describe("resolveStudentFromEnrollment", () => {
  it("enrollment found → kind:resolved with student data", async () => {
    const { deps } = makeTestCaseDeps({
      canvasResults: [[{ id: 1, course_id: 100, type: "StudentEnrollment", user_id: 42, user: { name: "Student A" } }]],
    })
    const r = await resolveStudentFromEnrollment("1", baseCanvas(), deps)
    expect(r).toMatchObject({ kind: "resolved", studentId: "42", studentName: "Student A" })
  })

  it("empty enrollment result → kind:empty (no fallback, caller checks other sources)", async () => {
    const { deps } = makeTestCaseDeps({ canvasResults: [[]] })
    const r = await resolveStudentFromEnrollment("1", baseCanvas(), deps)
    expect(r).toEqual({ kind: "empty" })
  })

  it("Canvas 401 → kind:auth", async () => {
    const { deps } = makeTestCaseDeps()
    deps.canvasFetch = async () => { throw new Error("Canvas API 401: Unauthorized") }
    const r = await resolveStudentFromEnrollment("1", baseCanvas(), deps)
    expect(r).toEqual({ kind: "auth" })
  })

  it("non-401 error → kind:unavailable (no email fallback)", async () => {
    const { deps } = makeTestCaseDeps()
    deps.canvasFetch = async () => { throw new Error("Canvas API 500: Server Error") }
    const r = await resolveStudentFromEnrollment("1", baseCanvas(), deps)
    expect(r).toEqual({ kind: "unavailable" })
  })
})

// ── resolveStudentFromContact ────────────────────────────────────────────────

describe("resolveStudentFromContact", () => {
  it("contact with Canvas_User_ID__c → kind:resolved", async () => {
    const { deps } = makeTestCaseDeps({
      records: { Contact: { Canvas_User_ID__c: "555", Name: "Contact Student" } },
    })
    const r = await resolveStudentFromContact("003TEST", deps)
    expect(r).toMatchObject({ kind: "resolved", studentId: "555", studentName: "Contact Student" })
  })

  it("contact without Canvas ID → kind:empty (no email fallback, even if Email present)", async () => {
    const { deps } = makeTestCaseDeps({
      records: { Contact: { Email: "student@unity.edu", Name: "No Canvas" } },
    })
    const r = await resolveStudentFromContact("003TEST", deps)
    expect(r).toEqual({ kind: "empty" })
  })

  it("contact fetch error → kind:unavailable, does not throw", async () => {
    const { deps } = makeTestCaseDeps()
    deps.getRecord = async () => { throw new Error("Contact not found") }
    const r = await resolveStudentFromContact("003TEST", deps)
    expect(r).toEqual({ kind: "unavailable" })
  })
})

// ── resolveStudent (orchestrator) ────────────────────────────────────────────

describe("resolveStudent", () => {
  it("account alone can resolve a Canvas ID", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Canvas_User_ID__pc: "42", Name: "Quick Resolve" } },
    })
    await resolveStudent({
      accountId: "001TEST", canvas: baseCanvas(),
    }, deps)

    const lastLoading = patches.filter(p => "loadingStudent" in p).pop()
    expect(lastLoading?.loadingStudent).toBe(false)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "42")).toBeDefined()
  })

  it("account miss → enrollment resolves", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" } },
      canvasResults: [[{ id: 1, course_id: 100, type: "StudentEnrollment", user_id: 55, user: { name: "Enrollment Student" } }]],
    })
    await resolveStudent({ accountId: "001TEST", enrollmentId: "1", canvas: baseCanvas() }, deps)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "55")).toBeDefined()
  })

  it("missing declared enrollment blocks Contact fallback", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" }, Contact: { Canvas_User_ID__c: "77", Name: "Contact Student" } },
      canvasResults: [[]],  // enrollment empty
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "1", contactId: "003TEST", canvas: baseCanvas(),
    }, deps)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "77")).toBeUndefined()
  })

  it("no declared Canvas ID anywhere → fails LOUD, never guesses", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" }, Contact: { Email: "x@unity.edu", Name: "No Canvas" } },
      canvasResults: [[]],  // enrollment empty
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "1", contactId: "003TEST", canvas: baseCanvas(),
    }, deps)

    const errorPatch = patches.find(p =>
      typeof p.studentError === "string" && p.studentError.includes("could not be confirmed"))
    expect(errorPatch).toBeDefined()
    // and crucially: no studentId was ever set
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId)).toBeUndefined()
  })

  it("Canvas 401 on enrollment → terminal auth error, stops (no contact attempt)", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Contact: { Canvas_User_ID__c: "999" } },  // would resolve if reached
    })
    deps.canvasFetch = async () => { throw new Error("Canvas API 401: Unauthorized") }
    await resolveStudent({ enrollmentId: "1", contactId: "003TEST", canvas: baseCanvas() }, deps)

    expect(patches.find(p => p.studentError === "canvas-session-required")).toBeDefined()
    // auth is terminal — contact (id 999) must NOT have been used
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "999")).toBeUndefined()
  })

  it("no identifiers at all → fails loud, no throw", async () => {
    const { deps, patches } = makeTestCaseDeps()
    await resolveStudent({ canvas: baseCanvas() }, deps)

    const errorPatch = patches.find(p =>
      typeof p.studentError === "string" && p.studentError.includes("could not be confirmed"))
    expect(errorPatch).toBeDefined()
    const lastLoading = patches.filter(p => "loadingStudent" in p).pop()
    expect(lastLoading?.loadingStudent).toBe(false)
  })

  it("unverified preferred name is withheld", async () => {
    // No declared Canvas ID — preferredName must NOT rescue resolution.
    const { deps, patches } = makeTestCaseDeps({ records: { Account: { Name: "No Canvas" } } })
    await resolveStudent({ preferredName: "Preferred Name", accountId: "001TEST", canvas: baseCanvas() }, deps)

    // No unverified name is published.
    expect(patches.find(p => "canvas" in p && p.canvas?.studentName === "Preferred Name")).toBeUndefined()
    // ...but the case still fails loud, with no studentId
    expect(patches.find(p =>
      typeof p.studentError === "string" && p.studentError.includes("could not be confirmed"))).toBeDefined()
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId)).toBeUndefined()
  })

  it("account resolves pronouns but not ID, enrollment later resolves ID: final label must come from the SAME source as the ID, never carried over from Account", async () => {
    // Synthetic scenario from the 2026-07-08 clearness-committee sitting
    // (docs/committees/2026-07-08-wrong-student-bridge-core-resolution-load.md,
    // finding #1): Account resolution can set studentPronouns/studentName
    // while leaving studentId null, then a LATER source (enrollment) resolves
    // the actual studentId. If the SF data is internally inconsistent, the
    // dean would see a correct Canvas ID/link paired with a stale label from
    // a different, unresolved source — right ID, wrong label. No FERPA data;
    // "Account Pronouns" and "Enrollment Name" below are synthetic markers,
    // not real values, chosen to make a cross-source leak obvious if present.
    const { deps, patches } = makeTestCaseDeps({
      records: {
        Account: { PersonPronouns: "Account Pronouns (unresolved source)" },
      },
      canvasResults: [[{ id: 1, course_id: 100, type: "StudentEnrollment", user_id: 999, user: { name: "Enrollment Name (resolved source)" } }]],
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "1", canvas: baseCanvas(),
    }, deps)

    const finalCanvasPatch = patches.filter(p => "canvas" in p).pop()
    expect(finalCanvasPatch?.canvas?.studentId).toBe("999")
    // The name must come from the source that resolved the ID (enrollment),
    // not be silently absent-of-conflict because Account's studentPronouns
    // happened not to collide with a name field. Pronouns from the
    // unresolved Account source must not survive into the final patch either.
    expect(finalCanvasPatch?.canvas?.studentName).toBe("Enrollment Name (resolved source)")
    expect(finalCanvasPatch?.canvas?.studentPronouns).toBeFalsy()
  })

  it("unexpected throw from orchestration itself (not a resolver) fails loud rather than hanging loadingStudent forever", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Canvas_User_ID__pc: "1" } },
    })
    let calls = 0
    const originalOnUpdate = deps.onUpdate
    deps.onUpdate = (patch) => {
      calls++
      if (calls === 1) throw new Error("synthetic orchestration defect")
      return originalOnUpdate(patch)
    }
    await resolveStudent({ accountId: "001TEST", canvas: baseCanvas() }, deps)

    const lastLoading = patches.filter(p => "loadingStudent" in p).pop()
    expect(lastLoading?.loadingStudent).toBe(false)
    const errorPatch = patches.find(p => p.studentError === "Student identity could not be confirmed — lookup failed unexpectedly")
    expect(errorPatch).toBeDefined()
  })

  it("prop: loadingStudent is always set true then false", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("account", "enrollment", "contact", "none"),
      async (path) => {
        const opts: Record<string, unknown> = {}
        if (path === "account") opts.records = { Account: { Canvas_User_ID__pc: "1" } }
        const { deps, patches } = makeTestCaseDeps(opts as any)

        const studentOpts: Record<string, unknown> = { canvas: baseCanvas() }
        if (path === "account") studentOpts.accountId = "001T"
        if (path === "enrollment") { studentOpts.enrollmentId = "1" }
        if (path === "contact") { studentOpts.contactId = "003T" }

        await resolveStudent(studentOpts as any, deps)

        const loadingPatches = patches.filter(p => "loadingStudent" in p)
        expect(loadingPatches.length).toBeGreaterThanOrEqual(2)
        expect(loadingPatches[0].loadingStudent).toBe(true)
        expect(loadingPatches[loadingPatches.length - 1].loadingStudent).toBe(false)
      }
    ), { numRuns: 10 })
  })
})

it("matches only the requested enrollment, independent of order", async () => {
  await fc.assert(fc.asyncProperty(
    fc.uniqueArray(fc.integer({ min: 1, max: 99999 }), { minLength: 3, maxLength: 3 }),
    async ([wanted, other, user]) => {
      const row = { id: wanted, user_id: user, course_id: 100, type: "StudentEnrollment" }
      const unrelated = { ...row, id: other, user_id: user + 1 }
      for (const rows of [[unrelated, row], [row, unrelated], [unrelated]]) {
        const { deps, patches } = makeTestCaseDeps({ canvasResults: [rows] })
        const result = await resolveStudent({ enrollmentId: String(wanted), canvas: baseCanvas() }, deps)
        expect(result?.studentId).toBe(rows.length === 2 ? String(user) : undefined)
        expect(patches.some(p => p.canvas?.studentId === String(user + 1))).toBe(false)
      }
    }), { seed: 47103, numRuns: 100 })
})

it("never publishes provisional links on conflicts, duplicate, wrong role or wrong course", async () => {
  const row = { id: 2, user_id: 8, course_id: 100, type: "StudentEnrollment" }
  for (const rows of [[row, row], [{ ...row, type: "TeacherEnrollment" }], [{ ...row, course_id: 101 }], [{ ...row, user_id: 9 }]]) {
    const { deps, patches } = makeTestCaseDeps({
      records: { Contact: { Canvas_User_ID__c: "8" } }, canvasResults: [rows],
    })
    await resolveStudent({ enrollmentId: "2", contactId: "003A", canvas: baseCanvas() }, deps)
    expect(patches.some(p => p.canvas?.studentId || p.canvas?.enrollmentUrl)).toBe(false)
    expect(patches.at(-1)?.studentError).toBeTruthy()
  }
})
