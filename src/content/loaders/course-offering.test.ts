// @vitest-environment node
import { describe, it, expect } from "vitest"
import fc from "fast-check"
import { loadCourseOffering, type LoadCourseOfferingDeps } from "./course-offering"

function makeDeps(overrides: Partial<{
  co: Record<string, unknown>
  sfStudents: unknown[]
  canvasEnrollments: unknown[]
  getRecordError: Error
  sfQueryError: Error
  canvasFetchError: Error
  staleAfter: number
}>): LoadCourseOfferingDeps {
  let callCount = 0
  const staleAfter = overrides.staleAfter ?? Infinity

  return {
    getRecord: async <T>(_type: string, _id: string): Promise<T> => {
      callCount++
      if (overrides.getRecordError) throw overrides.getRecordError
      return (overrides.co ?? { Name: "Test Course" }) as T
    },
    participants: async () => {
      callCount++
      if (overrides.sfQueryError) throw overrides.sfQueryError
      return (overrides.sfStudents ?? []) as Awaited<ReturnType<LoadCourseOfferingDeps["participants"]>>
    },
    canvasFetch: async <T>(_path: string): Promise<T> => {
      callCount++
      if (overrides.canvasFetchError) throw overrides.canvasFetchError
      return (overrides.canvasEnrollments ?? []).map((row, i) => ({
        id: i+1, type: "StudentEnrollment", course_id: Number(overrides.co?.Canvas_Course_ID__c), ...row as object,
      })) as T
    },
    isStale: () => callCount > staleAfter,
  }
}

describe("loadCourseOffering", () => {
  it("happy path: joins on Canvas User ID, carries Contact + grades", async () => {
    const deps = makeDeps({
      co: { Name: "BIO 101 Fall 2025", Canvas_Course_ID__c: "500", Academic_Term_Display_Name__c: "F25" },
      sfStudents: [
        { Id: "COP1", ParticipantContactId: "003A", Canvas_Enrollment_ID__c: "1", Contact: { AccountId: "001A", Name: "Alice", Email: "alice@unity.edu", Canvas_User_ID__c: "42" } },
      ],
      canvasEnrollments: [
        { user_id: 42, user: { name: "Alice" }, grades: { current_score: 92.5, current_grade: "A" }, last_activity_at: "2025-11-01T00:00:00Z", enrollment_state: "active" },
      ],
    })

    const result = await loadCourseOffering("CO001", deps)

    expect(result.offeringName).toBe("BIO 101 Fall 2025")
    expect(result.canvasCourseId).toBe("500")
    expect(result.error).toBeNull()
    expect(result.students).toHaveLength(1)
    expect(result.students[0].name).toBe("Alice")
    expect(result.students[0].contactId).toBe("003A")
    expect(result.students[0].canvasUserId).toBe("42")
    expect(result.students[0].currentScore).toBe(92.5)
    expect(result.students[0].lastActivityAt).toBe("2025-11-01T00:00:00Z")
  })

  it("CO without Canvas ID → no Canvas roster, no error", async () => {
    const deps = makeDeps({
      co: { Name: "No Canvas Course" },
      sfStudents: [
        { Id: "COP1", ParticipantContactId: "003A", Contact: { AccountId: "001A", Name: "Bob" } },
      ],
    })

    const result = await loadCourseOffering("CO002", deps)

    expect(result.canvasCourseId).toBeNull()
    expect(result.students).toHaveLength(1)
    expect(result.students[0].currentScore).toBeNull()
  })

  it("SOQL error surfaces in diagnostics, Canvas roster still works", async () => {
    const deps = makeDeps({
      co: { Name: "Error Course", Canvas_Course_ID__c: "600" },
      sfQueryError: new Error("hed__Course_Enrollment__c not found"),
      canvasEnrollments: [
        { user_id: 55, user: { name: "Canvas Student" }, grades: { current_score: 88, current_grade: "B+" }, last_activity_at: null, enrollment_state: "active" },
      ],
    })

    const result = await loadCourseOffering("CO003", deps)

    // SOQL error should be in diagnostics
    const errorDiag = result.diagnostics.find(d => d.type === "co-enrollment-error")
    expect(errorDiag).toBeDefined()
    // Canvas students should still load
    expect(result.students).toHaveLength(1)
    expect(result.students[0].name).toBe("Canvas Student")
    expect(result.students[0].currentScore).toBe(88)
  })

  it("Canvas 401 → canvas-session-required error", async () => {
    const deps = makeDeps({
      co: { Name: "Auth Fail", Canvas_Course_ID__c: "700" },
      sfStudents: [],
      canvasFetchError: new Error("Canvas API 401: Unauthorized"),
    })

    const result = await loadCourseOffering("CO004", deps)

    expect(result.error).toBe("canvas-session-required")
  })

  it("CO fetch error → graceful error result", async () => {
    const deps = makeDeps({
      getRecordError: new Error("Not found"),
    })

    const result = await loadCourseOffering("CO_ERR", deps)

    expect(result.error).toContain("Could not load Course Offering")
    expect(result.students).toEqual([])
  })

  it("prop: stale before Canvas fetch → empty students", async () => {
    await fc.assert(fc.asyncProperty(
      fc.nat({ max: 1 }),
      async (staleAfter) => {
        const deps = makeDeps({
          co: { Name: "Stale", Canvas_Course_ID__c: "800" },
          sfStudents: [{ Id: "COP1", Contact: { AccountId: "001A", Name: "Stale Student" } }],
          canvasEnrollments: [{ user_id: 1, user: { name: "S" }, enrollment_state: "active" }],
          staleAfter,
        })

        const result = await loadCourseOffering("CO_STALE", deps)

        expect(result.students).toEqual([])
      }
    ), { numRuns: 5 })
  })

  it("duplicate names + shared email prefix → still joined correctly via Canvas ID", async () => {
    // Regression guard: identity comes from Canvas User ID only. Even when two
    // students share a display name AND we'd otherwise collide via name, the
    // id↔id join gives each Canvas user its own SF Contact.
    const deps = makeDeps({
      co: { Name: "BIO 101", Canvas_Course_ID__c: "500" },
      sfStudents: [
        { Id: "COP_A", ParticipantContactId: "003AAA", Canvas_Enrollment_ID__c: "1", Contact: { AccountId: "001A", Name: "John Smith", Email: "john.smith.a@unity.edu", Canvas_User_ID__c: "1" } },
        { Id: "COP_B", ParticipantContactId: "003BBB", Canvas_Enrollment_ID__c: "2", Contact: { AccountId: "001A", Name: "John Smith", Email: "john.smith.b@unity.edu", Canvas_User_ID__c: "2" } },
      ],
      canvasEnrollments: [
        { user_id: 1, user: { name: "John Smith", login_id: "john.smith.a@unity.edu" }, grades: { current_score: 90, current_grade: "A" }, last_activity_at: null, enrollment_state: "active" },
        { user_id: 2, user: { name: "John Smith", login_id: "john.smith.b@unity.edu" }, grades: { current_score: 70, current_grade: "C" }, last_activity_at: null, enrollment_state: "active" },
      ],
    })

    const result = await loadCourseOffering("CO_DUPNAME", deps)

    expect(result.students).toHaveLength(2)
    const a = result.students.find(s => s.canvasUserId === "1")
    const b = result.students.find(s => s.canvasUserId === "2")
    expect(a?.contactId).toBe("003AAA")
    expect(b?.contactId).toBe("003BBB")
    expect(result.error).toBeNull()
  })

  it("Canvas user with no matching SF Canvas_User_ID__c → loud error, no silent fallback", async () => {
    // Two Canvas enrollments; only one has a matching SF Contact by Canvas ID.
    // The unmatched Canvas user must NOT inherit the other's SF Contact by name/email.
    const deps = makeDeps({
      co: { Name: "BIO 101", Canvas_Course_ID__c: "500" },
      sfStudents: [
        { Id: "COP_A", ParticipantContactId: "003AAA", Canvas_Enrollment_ID__c: "1", Contact: { AccountId: "001A", Name: "Alice", Email: "alice@unity.edu", Canvas_User_ID__c: "1" } },
      ],
      canvasEnrollments: [
        { user_id: 1, user: { name: "Alice", login_id: "alice@unity.edu" }, grades: { current_score: 90, current_grade: "A" }, last_activity_at: null, enrollment_state: "active" },
        { user_id: 999, user: { name: "Alice", login_id: "alice@unity.edu" }, grades: { current_score: 50, current_grade: "F" }, last_activity_at: null, enrollment_state: "active" },
      ],
    })

    const result = await loadCourseOffering("CO_ORPHAN", deps)

    expect(result.students).toHaveLength(2)
    const matched = result.students.find(s => s.canvasUserId === "1")
    const orphan = result.students.find(s => s.canvasUserId === "999")
    expect(matched?.contactId).toBe("003AAA")
    // Orphan Canvas user must not silently inherit Alice's SF contact by email/name.
    expect(orphan?.contactId).toBeNull()
    // Loud UI error surfaces the mismatch.
    expect(result.error).toContain("Roster mismatch")
    expect(result.error).toContain("1 Canvas student")
    // Per-user diagnostic identifies which Canvas user didn't match.
    const mismatch = result.diagnostics.find(d => d.type === "student-id-mismatch")
    expect(mismatch).toBeDefined()
    expect(mismatch?.detail).not.toContain("999")
  })

  it("SF Contact missing Canvas_User_ID__c → counted in diagnostics, cannot enrich", async () => {
    const deps = makeDeps({
      co: { Name: "BIO 101", Canvas_Course_ID__c: "500" },
      sfStudents: [
        { Id: "COP_A", ParticipantContactId: "003AAA", Canvas_Enrollment_ID__c: "1", Contact: { AccountId: "001A", Name: "Alice", Email: "alice@unity.edu" /* no Canvas_User_ID__c */ } },
      ],
      canvasEnrollments: [
        { user_id: 1, user: { name: "Alice", login_id: "alice@unity.edu" }, grades: { current_score: 90, current_grade: "A" }, last_activity_at: null, enrollment_state: "active" },
      ],
    })

    const result = await loadCourseOffering("CO_NOID", deps)

    // SF row is present but unjoinable.
    const warn = result.diagnostics.find(d => d.type === "missing-canvas-id")
    expect(warn?.detail).toContain("no Canvas_User_ID__c")
    // Canvas user is unmatched → roster-mismatch error surfaces loudly.
    expect(result.students[0].contactId).toBeNull()
    expect(result.error).toContain("lack a usable Canvas User ID")
  })

  it("prop: never throws", async () => {
    await fc.assert(fc.asyncProperty(
      fc.boolean(),
      fc.boolean(),
      async (getRecordFails, canvasFails) => {
        const deps = makeDeps({
          ...(getRecordFails ? { getRecordError: new Error("fail") } : { co: { Name: "X" } }),
          ...(canvasFails ? { canvasFetchError: new Error("fail") } : {}),
        })

        // Should not throw
        const result = await loadCourseOffering("CO_ANY", deps)
        expect(result).toBeDefined()
        expect(result.diagnostics).toBeDefined()
      }
    ), { numRuns: 10 })
  })
})

it("does not choose between different Contacts or sections by row order", async () => {
  const co = { Canvas_Course_ID__c: "100" }
  const rows = ["003A", "003B"].map(ParticipantContactId => ({
    ParticipantContactId, Contact: { Canvas_User_ID__c: "8", AccountId: "001A" },
  }))
  const student = { user_id: 8, grades: { current_score: 95 } }
  for (const sfStudents of [rows, [...rows].reverse(), rows.slice(0, 1)]) {
    const result = await loadCourseOffering("CO", makeDeps({
      co, sfStudents, canvasEnrollments: sfStudents.length > 1 ? [student] : [student, student],
    }))
    expect(result.error).toContain("conflicting")
    expect(result.students[0]).toMatchObject({ accountId: null, contactId: null, currentScore: null })
  }
})

it.each([22, "22", 0, "22bad", "  ", 22.5, Number.MAX_SAFE_INTEGER + 1])("validates enrollment ID %s before joining", async value => {
  const result = await loadCourseOffering("CO", makeDeps({
    co: { Canvas_Course_ID__c: "100" },
    sfStudents: [{ ParticipantContactId: "003A", Canvas_Enrollment_ID__c: value,
      Contact: { AccountId: "001A", Canvas_User_ID__c: "8" } }],
    canvasEnrollments: [{ id: 22, user_id: 8, grades: { current_score: 95 } }],
  }))
  const valid = value === 22 || value === "22"
  expect(result.students[0].accountId).toBe(valid ? "001A" : null)
  expect(result.students[0].currentScore).toBe(valid ? 95 : null)
})

it("keeps the verified enrollment when both rosters arrive in arbitrary order", async () => {
  const participant = { ParticipantContactId: "003A", Contact: { AccountId: "001A", Canvas_User_ID__c: "8" } }
  const links = [22, "22"].map(id => ({ ...participant, Canvas_Enrollment_ID__c: id }))
  const roster = [11, 22, 33].map(id => ({ id, user_id: 8, grades: { current_score: id } }))
  await fc.assert(fc.asyncProperty(
    fc.shuffledSubarray(links, { minLength: links.length }),
    fc.shuffledSubarray(roster, { minLength: roster.length }),
    async (sfStudents, canvasEnrollments) => {
      const result = await loadCourseOffering("CO", makeDeps({
        co: { Canvas_Course_ID__c: "100" }, sfStudents, canvasEnrollments,
      }))
      expect(result.students).toHaveLength(1)
      expect(result.students[0]).toMatchObject({ accountId: "001A", contactId: "003A", currentScore: 22 })
    },
  ), { seed: 103, numRuns: 30 })
})

it.each(["1", null])("withholds links and scores when another participant (%s) claims this enrollment", async claimant => {
  const sfStudents = [
    { ParticipantContactId: "003A", Canvas_Enrollment_ID__c: "12", Contact: { Canvas_User_ID__c: claimant } },
    { ParticipantContactId: "003B", Contact: { Canvas_User_ID__c: "2", AccountId: "001B" } },
  ]
  for (const order of [sfStudents, [...sfStudents].reverse()]) {
    const result = await loadCourseOffering("CO", makeDeps({
      co: { Canvas_Course_ID__c: "100" }, sfStudents: order,
      canvasEnrollments: [{ id: 12, user_id: 2, grades: { current_score: 97 } }],
    }))
    expect(result.error).toContain("conflicting")
    expect(result.students[0]).toMatchObject({ accountId: null, contactId: null, currentScore: null })
  }
})
