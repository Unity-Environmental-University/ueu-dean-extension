import fc from "fast-check"
import { beforeEach, expect, it, vi } from "vitest"
import { grading, hasCanvasTab } from "./grading"
import { CANVAS_URL } from "../constants"
import { boundary, tabHint, type Review } from "../grading"

const query = vi.hoisted(() => vi.fn())
vi.mock("webextension-polyfill", () => ({
  default: { tabs: { query }, cookies: { get: async () => ({ value: "test" }) } },
}))
const user = {
  id: 2,
  user_id: 3,
  course_section_id: 10,
  user: { name: "Teacher" },
  role: "TeacherEnrollment",
  role_id: 4,
  type: "TeacherEnrollment",
  enrollment_state: "active",
  limit_privileges_to_course_section: false,
}
const past = "2024-01-01T00:00:00Z"
const future = "2098-01-01T00:00:00Z"
let course: Record<string, unknown>, term: Record<string, unknown>, source: Record<string, unknown>
let teacher: typeof user, section: any, members: any[], writes: string[], rights: boolean, actor: number
beforeEach(() => {
  course = { id: 1, name: "Demo", workflow_state: "available", time_zone: "America/New_York",
    root_account_id: 5, enrollment_term_id: 6, restrict_enrollments_to_course_dates: true,
    start_at: null, end_at: past }
  term = { id: 6, workflow_state: "active", overrides: {}, start_at: null, end_at: past }
  source = { id: 10, course_id: 1, name: "Original", restrict_enrollments_to_section_dates: false,
    start_at: null, end_at: null }
  teacher = { ...user }
  section = null
  members = []
  writes = []
  rights = true
  actor = 9
  query.mockResolvedValue([{ url: CANVAS_URL + "/courses/1/settings" }])
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace("/api/v1", "")
    const body = init.body && JSON.parse(String(init.body))
    if (body) writes.push(init.method + " " + path)
    function result() {
      switch (path) {
        case "/users/self":
          return { id: actor }
        case "/courses/1":
          return course
        case "/accounts/5/terms/6":
          return term
        case "/courses/1/permissions":
          return {
            read_roster: true,
            manage_sections_add: true,
            manage_sections_edit: true,
            add_teacher_to_course: rights,
          }
        case "/courses/1/enrollments":
          return [teacher, ...members]
        case "/courses/1/sections":
          if (body)
            return (section = { ...body.course_section, id: 11, total_students: 0, course_id: 1 })
          return [source, ...(section ? [section] : [])]
        case "/sections/11":
          if (body) Object.assign(section, body.course_section)
          return section
        case "/sections/11/enrollments":
          if (body) members.push({ ...teacher, ...body.enrollment, course_section_id: 11, id: 12 })
          return members
        default:
          throw Error(path)
      }
    }
    return Response.json(result())
  })
})
const read = () => grading({ course: 1 }) as Promise<Review>
const save = async (deadline = "2099-01-01", review?: Review) =>
  grading({ course: 1, enrollment: 2, deadline, review: review ?? (await read()) })
it("checks DST offsets separately", () => {
  expect(boundary("2027-03-14", "00:00", "America/New_York")).toBe("2027-03-14T05:00:00.000Z")
  expect(boundary("2027-03-14", "23:59", "America/New_York")).toBe("2027-03-15T03:59:00.000Z")
})
it("requires the correct Canvas origin and rechecks before writing", async () => {
  const review = await read()
  query.mockResolvedValue([{ url: "https://example.org" }])
  expect(await hasCanvasTab()).toBe(false)
  await expect(save(undefined, review)).rejects.toThrow(tabHint)
  expect(writes).toEqual([])
})
it("does not grant permissions to restricted or non-teacher roles", async () => {
  teacher.limit_privileges_to_course_section = true
  expect((await read()).teachers).toEqual([])
  teacher = { ...user, role: "Teacher - grades locked" }
  expect((await read()).teachers).toEqual([])
  teacher = { ...user, type: "TaEnrollment" }
  expect((await read()).teachers).toEqual([])
  rights = false
  await expect(read()).rejects.toThrow(/permissions/)
  expect(writes).toEqual([])
})
it("only touches the extension section, reuses it and verifies the receipt", async () => {
  expect(await save()).toMatchObject({ receipt: expect.stringContaining("Enrollment #12") })
  await save()
  await save("2099-01-02")
  expect(writes).toEqual([
    "POST /courses/1/sections",
    "POST /sections/11/enrollments",
    "PUT /sections/11",
  ])
  expect(members).toHaveLength(1)
  expect(section.restrict_enrollments_to_section_dates).toBe(true)
  await expect(save()).rejects.toThrow(/later/)
  section.total_students = 1
  await expect(save("2099-01-03")).rejects.toThrow(/changed/)
  expect(writes).toHaveLength(3)
})
it("blocks an account switch or a stale instructor", async () => {
  const review = await read()
  actor++
  await expect(save(undefined, review)).rejects.toThrow(/changed/)
  actor--
  teacher.user_id++
  await expect(save(undefined, review)).rejects.toThrow(/changed/)
  expect(writes).toEqual([])
})

it("aborts before creating a section if the offering changed during review", async () => {
  const review = await read()
  const guard = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Page changed"))
  await expect(grading({ course: 1, enrollment: 2, deadline: "2099-01-01", review }, guard)).rejects.toThrow(/changed/)
  expect(writes).toEqual([])
})

it("refuses manual conclusion and leaves a reset parent course untouched", async () => {
  await save()
  course.end_at = "2023-01-01T00:00:00Z"
  await save()
  course.workflow_state = "completed"
  await expect(read()).rejects.toThrow(/concluded/)
  expect(writes).toEqual(["POST /courses/1/sections", "POST /sections/11/enrollments"])
})

it.each([
  ["future course", () => { course.start_at = future }],
  ["ongoing course", () => { course.end_at = future }],
  ["open course", () => { course.end_at = null }],
  ["future section", () => { source.start_at = future }],
  ["ongoing section", () => { source.restrict_enrollments_to_section_dates = true; source.end_at = future }],
  ["ongoing term", () => { term.end_at = future }],
  ["unknown term end", () => { term.end_at = null }],
  ["invalid date", () => { term.end_at = "yesterday" }],
  ["term override", () => { term.overrides = { TeacherEnrollment: { start_at: null, end_at: future } } }],
  ["future teacher", () => { term.overrides = { TeacherEnrollment: { start_at: future, end_at: null } } }],
] as const)("rejects %s on confirmation with zero writes", async (_, change) => {
  const review = await read()
  expect(review.teachers).toHaveLength(1)
  change()
  await expect(save(undefined, review)).rejects.toThrow(/changed/)
  expect((await read()).teachers).toEqual([])
  expect(writes).toEqual([])
})

it("requires permission to see teacher overrides", async () => {
  const review = await read()
  delete term.overrides
  await expect(save(undefined, review)).rejects.toThrow(/manually/)
  expect(writes).toEqual([])
})

it("rejects every changed teacher role before writing", async () => {
  const review = await read()
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 9999 }).filter(role => role !== user.role_id),
    async role => {
      teacher.role_id = role
      await expect(save(undefined, review)).rejects.toThrow(/changed/)
      expect(writes).toEqual([])
    }), { seed: 84601, numRuns: 25 })
})

it("rejects malformed roster identities even when confirmation is otherwise valid", async () => {
  const review = await read()
  Object.assign(teacher, { user: { id: 99, name: "Someone else" } })
  await expect(save(undefined, review)).rejects.toThrow(/roster/)
  expect(writes).toEqual([])
})
