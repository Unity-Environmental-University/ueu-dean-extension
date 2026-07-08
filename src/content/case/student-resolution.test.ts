// @vitest-environment node
import { describe, it, expect } from "vitest"
import fc from "fast-check"
import {
  resolveFromAccount,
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

// ── resolveFromAccount ───────────────────────────────────────────────────────

describe("resolveFromAccount", () => {
  it("prop: account with Canvas_User_ID__pc sets studentId", async () => {
    await fc.assert(fc.asyncProperty(
      fc.stringMatching(/^[0-9]{1,10}$/),
      async (canvasId) => {
        const { deps } = makeTestCaseDeps({
          records: { Account: { Canvas_User_ID__pc: canvasId, Name: "Test" } },
        })
        const result = await resolveFromAccount("001TEST", baseCanvas(), deps)
        expect(result?.studentId).toBe(canvasId)
      }
    ), { numRuns: 20 })
  })

  it("prop: account with Gender_Identity__c sets studentPronouns", async () => {
    await fc.assert(fc.asyncProperty(
      fc.constantFrom("she/her", "he/him", "they/them"),
      async (pronouns) => {
        const { deps } = makeTestCaseDeps({
          records: { Account: { Canvas_User_ID__pc: "123", Gender_Identity__c: pronouns } },
        })
        const result = await resolveFromAccount("001TEST", baseCanvas(), deps)
        expect(result?.studentPronouns).toBe(pronouns)
      }
    ), { numRuns: 5 })
  })

  it("account without Canvas ID returns canvas unchanged", async () => {
    const { deps } = makeTestCaseDeps({ records: { Account: { Name: "No Canvas" } } })
    const result = await resolveFromAccount("001TEST", baseCanvas(), deps)
    expect(result?.studentId).toBeNull()
  })

  it("account fetch error returns canvas unchanged, does not throw", async () => {
    const { deps } = makeTestCaseDeps()
    deps.getRecord = async () => { throw new Error("network error") }
    const result = await resolveFromAccount("001TEST", baseCanvas(), deps)
    expect(result).toBeDefined()
  })
})

// ── resolveStudentFromEnrollment ─────────────────────────────────────────────

describe("resolveStudentFromEnrollment", () => {
  it("enrollment found → kind:resolved with student data", async () => {
    const { deps } = makeTestCaseDeps({
      canvasResults: [[{ id: 1, user_id: 42, user: { name: "Student A" } }]],
    })
    const r = await resolveStudentFromEnrollment("ENR001", baseCanvas(), deps)
    expect(r).toMatchObject({ kind: "resolved", studentId: "42", studentName: "Student A" })
  })

  it("empty enrollment result → kind:empty (no fallback, caller checks other sources)", async () => {
    const { deps } = makeTestCaseDeps({ canvasResults: [[]] })
    const r = await resolveStudentFromEnrollment("ENR001", baseCanvas(), deps)
    expect(r).toEqual({ kind: "empty" })
  })

  it("Canvas 401 → kind:auth", async () => {
    const { deps } = makeTestCaseDeps()
    deps.canvasFetch = async () => { throw new Error("Canvas API 401: Unauthorized") }
    const r = await resolveStudentFromEnrollment("ENR001", baseCanvas(), deps)
    expect(r).toEqual({ kind: "auth" })
  })

  it("non-401 error → kind:empty (no email fallback)", async () => {
    const { deps } = makeTestCaseDeps()
    deps.canvasFetch = async () => { throw new Error("Canvas API 500: Server Error") }
    const r = await resolveStudentFromEnrollment("ENR001", baseCanvas(), deps)
    expect(r).toEqual({ kind: "empty" })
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

  it("contact fetch error → kind:empty, does not throw", async () => {
    const { deps } = makeTestCaseDeps()
    deps.getRecord = async () => { throw new Error("Contact not found") }
    const r = await resolveStudentFromContact("003TEST", deps)
    expect(r).toEqual({ kind: "empty" })
  })
})

// ── resolveStudent (orchestrator) ────────────────────────────────────────────

describe("resolveStudent", () => {
  it("account has Canvas ID → resolves immediately, no further lookups", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Canvas_User_ID__pc: "42", Name: "Quick Resolve" } },
    })
    await resolveStudent({
      accountId: "001TEST", contactId: "003TEST", enrollmentId: "ENR001", canvas: baseCanvas(),
    }, deps)

    const lastLoading = patches.filter(p => "loadingStudent" in p).pop()
    expect(lastLoading?.loadingStudent).toBe(false)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "42")).toBeDefined()
  })

  it("account miss → enrollment resolves", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" } },
      canvasResults: [[{ id: 1, user_id: 55, user: { name: "Enrollment Student" } }]],
    })
    await resolveStudent({ accountId: "001TEST", enrollmentId: "ENR001", canvas: baseCanvas() }, deps)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "55")).toBeDefined()
  })

  it("account miss, enrollment empty → contact resolves", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" }, Contact: { Canvas_User_ID__c: "77", Name: "Contact Student" } },
      canvasResults: [[]],  // enrollment empty
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "ENR001", contactId: "003TEST", canvas: baseCanvas(),
    }, deps)
    expect(patches.find(p => "canvas" in p && p.canvas?.studentId === "77")).toBeDefined()
  })

  it("no declared Canvas ID anywhere → fails LOUD, never guesses", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Name: "No Canvas" }, Contact: { Email: "x@unity.edu", Name: "No Canvas" } },
      canvasResults: [[]],  // enrollment empty
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "ENR001", contactId: "003TEST", canvas: baseCanvas(),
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
    await resolveStudent({ enrollmentId: "ENR001", contactId: "003TEST", canvas: baseCanvas() }, deps)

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

  it("preferredName is kept as a display label only, never resolves identity", async () => {
    // No declared Canvas ID — preferredName must NOT rescue resolution.
    const { deps, patches } = makeTestCaseDeps({ records: { Account: { Name: "No Canvas" } } })
    await resolveStudent({ preferredName: "Preferred Name", accountId: "001TEST", canvas: baseCanvas() }, deps)

    // name shows up as a label...
    expect(patches.find(p => "canvas" in p && p.canvas?.studentName === "Preferred Name")).toBeDefined()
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
        // Account has NO Canvas_User_ID__pc (so it can't resolve studentId)
        // but DOES carry a gender-identity/pronouns field — resolveFromAccount
        // sets studentPronouns unconditionally even when studentId stays null.
        Account: { Gender_Identity__c: "Account Pronouns (unresolved source)" },
      },
      canvasResults: [[{ id: 1, user_id: 999, user: { name: "Enrollment Name (resolved source)" } }]],
    })
    await resolveStudent({
      accountId: "001TEST", enrollmentId: "ENR001", canvas: baseCanvas(),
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
    // Every individual resolver (resolveFromAccount, resolveStudentFromEnrollment,
    // resolveStudentFromContact) already catches its own errors internally —
    // this test is specifically NOT about those; a throw inside one of them
    // is absorbed by that resolver's own catch and never reaches here. It
    // targets the orchestration logic in resolveStudent itself, which had no
    // try/catch before this fix: simulate a defect there by making
    // deps.onUpdate throw on its very FIRST call — the
    // `{ loadingStudent: true, studentError: null }` write that happens
    // directly in resolveStudentInner's own body, before any resolver runs —
    // a stand-in for any future bug in the orchestration code itself.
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
    const errorPatch = patches.find(p => p.studentError === "Student identity resolution failed unexpectedly")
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
        if (path === "enrollment") { studentOpts.enrollmentId = "ENR"; deps.canvasFetch = async () => [] }
        if (path === "contact") { studentOpts.contactId = "003T"; deps.getRecord = async () => ({}) }

        await resolveStudent(studentOpts as any, deps)

        const loadingPatches = patches.filter(p => "loadingStudent" in p)
        expect(loadingPatches.length).toBeGreaterThanOrEqual(2)
        expect(loadingPatches[0].loadingStudent).toBe(true)
        expect(loadingPatches[loadingPatches.length - 1].loadingStudent).toBe(false)
      }
    ), { numRuns: 10 })
  })
})
