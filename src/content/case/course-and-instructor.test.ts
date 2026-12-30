// @vitest-environment node
import { describe, it, expect } from "vitest"
import fc from "fast-check"
import { resolveCanvasFromCo, resolveInstructor } from "./course-and-instructor"
import { makeTestCaseDeps } from "../../test-utils"

// ── resolveCanvasFromCo ──────────────────────────────────────────────────────

describe("resolveCanvasFromCo", () => {
  it("prop: CO with Canvas_Course_ID__c returns the ID", async () => {
    await fc.assert(fc.asyncProperty(
      fc.stringMatching(/^[1-9][0-9]{0,9}$/),
      async (canvasCourseId) => {
        const { deps } = makeTestCaseDeps({
          records: { CourseOffering: { Name: "BIO 101", Canvas_Course_ID__c: canvasCourseId } },
        })
        let calledName: string | null = null
        const onName = (n: string) => { calledName = n }

        const result = await resolveCanvasFromCo("CO001", onName, deps)

        expect(result).toBe(canvasCourseId)
        expect(calledName).toBe("BIO 101")
      }
    ), { numRuns: 20 })
  })

  it("CO without Canvas Course ID returns null and sets error", async () => {
    const { deps, patches } = makeTestCaseDeps({
      records: { CourseOffering: { Name: "No Canvas" } },
    })

    const result = await resolveCanvasFromCo("CO001", () => {}, deps)

    expect(result).toBeNull()
    const errorPatch = patches.find(p => p.courseOfferingError != null)
    expect(errorPatch?.courseOfferingError).toContain("No Canvas Course ID")
  })

  it("CO fetch error returns null gracefully", async () => {
    const { deps, patches } = makeTestCaseDeps()
    deps.getRecord = async () => { throw new Error("Not found") }

    const result = await resolveCanvasFromCo("CO001", () => {}, deps)

    expect(result).toBeNull()
    const errorPatch = patches.find(p => p.courseOfferingError != null)
    expect(errorPatch).toBeDefined()
  })

  it("prop: sets loadingCourseOffering true then false", async () => {
    await fc.assert(fc.asyncProperty(
      fc.boolean(),
      async (hasCanvasId) => {
        const records: Record<string, unknown> = { Name: "Test" }
        if (hasCanvasId) records.Canvas_Course_ID__c = "123"
        const { deps, patches } = makeTestCaseDeps({
          records: { CourseOffering: records },
        })

        await resolveCanvasFromCo("CO001", () => {}, deps)

        const loadingPatches = patches.filter(p => "loadingCourseOffering" in p)
        expect(loadingPatches[0]?.loadingCourseOffering).toBe(true)
        expect(loadingPatches[loadingPatches.length - 1]?.loadingCourseOffering).toBe(false)
      }
    ), { numRuns: 10 })
  })
})

// ── resolveInstructor ────────────────────────────────────────────────────────

describe("resolveInstructor", () => {
  it("SF ID resolves as Account with Canvas user ID", async () => {
    const sfId = "001ABCDEFGHIJKLM"  // 18 char alphanumeric
    const { deps, patches } = makeTestCaseDeps({
      records: { Account: { Canvas_User_ID__pc: "999", Name: "Prof Smith" } },
    })

    await resolveInstructor("Prof Smith", "smith@unity.edu", sfId, "100", deps)

    const instructorPatch = patches.find(p => "instructor" in p && p.instructor?.canvasId === "999")
    expect(instructorPatch).toBeDefined()
    expect(instructorPatch?.instructor?.name).toBe("Prof Smith")
  })

  it("003-prefix ID routes directly to Contact (skips Account)", async () => {
    const sfId = "003ABCDEFGHIJKLM"
    const fetchedTypes: string[] = []
    const { deps, patches } = makeTestCaseDeps()
    deps.getRecord = async <T>(type: string, _id: string): Promise<T> => {
      fetchedTypes.push(type)
      return { Canvas_User_ID__c: "888", Name: "Contact Prof" } as T
    }

    await resolveInstructor(null, "prof@unity.edu", sfId, "100", deps)

    // Should go straight to Contact, never try Account
    expect(fetchedTypes).toEqual(["Contact"])
    const instructorPatch = patches.find(p => "instructor" in p && p.instructor?.canvasId === "888")
    expect(instructorPatch).toBeDefined()
  })

  it("no SF ID, has email, exact Canvas match → attaches instructor", async () => {
    const { deps, patches } = makeTestCaseDeps({
      canvasResults: [
        [{ id: 777, name: "Canvas Prof", email: "prof@unity.edu" }],
      ],
    })

    await resolveInstructor("Prof", "prof@unity.edu", null, "100", deps)

    const instructorPatch = patches.find(p => "instructor" in p && p.instructor?.canvasId === "777")
    expect(instructorPatch).toBeDefined()
  })

  it("no SF ID, single Canvas result whose email does NOT match → rejects loose match (regression guard)", async () => {
    // Prior implementation silently accepted users[0] when users.length === 1, even if
    // the email didn't match the search term. Same silent wrong-attribution bug as the
    // student version of this path. Now we require a strict email/login_id match.
    const { deps, patches } = makeTestCaseDeps({
      canvasResults: [
        [{ id: 777, name: "Different Person", email: "someone-else@unity.edu" }],
      ],
    })

    await resolveInstructor("Prof", "prof@unity.edu", null, "100", deps)

    const matched = patches.find(p => "instructor" in p && p.instructor?.canvasId === "777")
    expect(matched).toBeUndefined()
    const rejection = patches.find(p =>
      p.diagnostics?.some(d => d.type === "instructor-lookup" && d.detail.includes("rejecting loose match"))
    )
    expect(rejection).toBeDefined()
  })

  it("no email, no SF ID → emits instructor with name only", async () => {
    const { deps, patches } = makeTestCaseDeps()

    await resolveInstructor("Just A Name", null, null, "100", deps)

    const instructorPatch = patches.find(p => "instructor" in p && p.instructor?.name === "Just A Name")
    expect(instructorPatch).toBeDefined()
    expect(instructorPatch?.instructor?.canvasId).toBeNull()
  })

  it("prop: always emits at least one instructor patch", async () => {
    await fc.assert(fc.asyncProperty(
      fc.option(fc.string({ minLength: 1 }), { nil: null }),
      fc.option(fc.emailAddress(), { nil: null }),
      async (name, email) => {
        const { deps, patches } = makeTestCaseDeps()

        await resolveInstructor(name, email, null, null, deps)

        const instructorPatches = patches.filter(p => "instructor" in p)
        expect(instructorPatches.length).toBeGreaterThanOrEqual(1)
      }
    ), { numRuns: 15 })
  })
})
