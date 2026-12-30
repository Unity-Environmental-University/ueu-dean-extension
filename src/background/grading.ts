import { accessExpired, type CourseDates, type Term } from "./expiry"
import { nextCanvasPath } from "../pagination"
import browser from "webextension-polyfill"
import { CANVAS_URL } from "../constants"
import { boundary, localDay, tabHint, type Request, type Review, type Teacher } from "../grading"

type Section = {
  id: number
  name: string
  course_id: number
  total_students?: number
  start_at: string | null
  end_at: string | null
  restrict_enrollments_to_section_dates: boolean
}
type Enrollment = {
  id: number
  user_id: number
  course_section_id: number
  user: { name: string }
  type: string
  role: string
  role_id: number
  enrollment_state: string
  limit_privileges_to_course_section: boolean
  start_at?: string
  end_at?: string
}
type Course = CourseDates & { id: number; name: string; time_zone: string; workflow_state: string }

export async function hasCanvasTab() {
  const pattern = CANVAS_URL.split("://")[0] + "://" + new URL(CANVAS_URL).hostname + "/*"
  const tabs = await browser.tabs.query({ url: pattern })
  return tabs.some((t) => t.url && new URL(t.url).origin === CANVAS_URL && !t.discarded)
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}

async function request(path: string, method = "GET", body?: object) {
  const headers: Record<string, string> = { Accept: "application/json" }
  if (body) {
    const cookie = await browser.cookies.get({ url: CANVAS_URL, name: "_csrf_token" })
    check(cookie?.value, "Sign in to Canvas again.")
    headers["X-CSRF-Token"] = decodeURIComponent(cookie.value)
    headers["Content-Type"] = "application/json"
    check(await hasCanvasTab(), tabHint)
  }
  const response = await fetch(CANVAS_URL + "/api/v1" + path, {
    method,
    headers,
    body: JSON.stringify(body),
    credentials: "include",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  })
  check(
    response.ok,
    response.status === 401
      ? "Sign in to Canvas."
      : response.status === 403
        ? "Canvas denied permission."
        : "Canvas could not complete the request.",
  )
  const data = await response.json()
  return { data, next: nextCanvasPath(response.headers.get("Link"), CANVAS_URL, "/api/v1" + path) }
}

async function list<T>(path: string): Promise<T[]> {
  const result: T[] = []
  let cursor = path + "&per_page=100&page=1"
  for (let page = 1; page <= 50; page++) {
    const { data, next } = await request(cursor)
    check(Array.isArray(data), "Could not verify the Canvas roster.")
    result.push(...data)
    if (!next) return result
    cursor = next.slice("/api/v1".length)
  }
  throw new Error("Too many records to safely verify.")
}

const states = ["active", "invited", "creation_pending", "inactive", "completed", "deleted", "rejected"]
  .map((s) => "state[]=" + s)
  .join("&")
const standard = (e: Enrollment) =>
  e.type === "TeacherEnrollment" &&
  e.role === "TeacherEnrollment" &&
  e.enrollment_state === "active" &&
  e.limit_privileges_to_course_section === false &&
  !e.start_at &&
  !e.end_at

async function review(id: number) {
  const path = "/courses/" + id
  const [{ data: actor }, { data: course }, { data: rights }] = await Promise.all([
    request("/users/self"),
    request(path),
    request(path + "/permissions"),
  ])
  const c: Course = course
  check(
    actor.id && c.id === id && c.workflow_state === "available" && c.time_zone,
    "Check the course status and time zone. Manually concluded courses require review.",
  )
  check(
    rights.read_roster &&
      rights.manage_sections_add &&
      rights.manage_sections_edit &&
      rights.add_teacher_to_course,
    "Canvas section and teacher enrollment permissions are required.",
  )
  const manual = "Cannot verify teacher term dates. Review access manually in Canvas."
  check(Number.isSafeInteger(c.root_account_id) && c.root_account_id > 0 &&
    Number.isSafeInteger(c.enrollment_term_id) && c.enrollment_term_id > 0, manual)
  const term: Term = await request(`/accounts/${c.root_account_id}/terms/${c.enrollment_term_id}?include[]=overrides`)
    .then(result => result.data)
    .catch(() => { throw new Error(manual) })
  check(term?.id === c.enrollment_term_id && term.overrides, manual)
  const sections = await list<Section>(path + "/sections?include[]=total_students")
  const roster = await list<Enrollment>(path + "/enrollments?type[]=TeacherEnrollment&" + states)
  const teachers: Teacher[] = []
  for (const e of roster) {
    if (!standard(e) || e.user_id === actor.id || !e.user?.name || !e.role_id) continue
    const source = sections.find((s) => s.id === e.course_section_id)
    const target = "Instructor access · " + id + " · " + e.user_id
    const matches = sections.filter((s) => s.name === target)
    if (
      (matches[0] && matches[0].total_students !== 0) ||
      !source || source.course_id !== id ||
      !accessExpired(c, source, term) ||
      /^Instructor access · /.test(source.name) ||
      matches.length > 1
    )
      continue
    const section = matches[0]
    if (section && (section.course_id !== id || !section.restrict_enrollments_to_section_dates ||
        !section.start_at || !(Date.parse(section.start_at) <= Date.now()) || !section.end_at ||
        !(Date.parse(section.start_at) < Date.parse(section.end_at)))) continue
    // A second, unrecognized teaching assignment may already be an extension.
    if (
      roster.some(
        (r) =>
          r.user_id === e.user_id &&
          r.id !== e.id &&
          r.enrollment_state !== "deleted" &&
          (r.course_section_id !== section?.id || !standard(r) || r.role_id !== e.role_id),
      )
    )
      continue
    teachers.push({
      id: e.user_id,
      name: e.user.name,
      source: source.name + " (#" + source.id + ")",
      enrollment: e.id,
      target,
      section: section?.id,
      until: section?.end_at || undefined,
    })
  }
  const today = localDay(c.time_zone)
  const start = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
  const view: Review = {
    actor: actor.id,
    course: id,
    name: c.name,
    zone: c.time_zone,
    today,
    start,
    teachers,
  }
  return { view, roster }
}

async function verifySection(id: number, section: number, teacher: Teacher) {
  const path = "/sections/" + section
  const { data: s } = await request(path + "?include[]=total_students")
  check(
    s.course_id === id && s.name === teacher.target && s.id === section && s.total_students === 0,
    "Section identity or student count could not be verified.",
  )
  const members = await list<Enrollment>(path + "/enrollments?" + states)
  check(
    members.length === 0 ||
      (members.length === 1 && standard(members[0]) && members[0].user_id === teacher.id),
    "This section has other or restricted enrollments. Review it in Canvas.",
  )
  return { s: s as Section, member: members[0] }
}

const busy = new Set<number>()
export async function grading(input: Request, verifySource: () => Promise<void> = async () => {}) {
  await verifySource()
  const { course: id, deadline } = input
  check(Number.isSafeInteger(id) && id > 0, "Missing Canvas course.")
  check(await hasCanvasTab(), tabHint)
  if (!input.review) return (await review(id)).view
  check(!busy.has(id), "An update is in progress. Check again shortly.")
  busy.add(id)
  try {
    const { view, roster } = await review(id)
    const t = view.teachers.find((x) => x.enrollment === input.enrollment)
    const previous = input.review.teachers.find((x) => x.enrollment === input.enrollment)
    check(
      t &&
        view.actor === input.review.actor &&
        view.course === input.review.course &&
        view.zone === input.review.zone &&
        view.today === input.review.today &&
        view.name === input.review.name &&
        JSON.stringify(t) === JSON.stringify(previous),
      "Course or instructor changed. Review again.",
    )
    check(
      deadline && /^\d{4}-\d\d-\d\d$/.test(deadline) && deadline >= view.today,
      "Choose a valid deadline.",
    )
    const start_at = boundary(view.start, "00:00", view.zone)
    const end_at = boundary(deadline, "23:59", view.zone)
    const course_section = {
      name: t.target,
      start_at,
      end_at,
      restrict_enrollments_to_section_dates: true,
    }
    const write = async (path: string, method: "POST" | "PUT", body: object) => {
      await verifySource()
      return request(path, method, body)
    }
    let section = t.section
    if (!section) {
      const { data } = await write("/courses/" + id + "/sections", "POST", { course_section })
      section = data.id
    }
    check(section && Number.isSafeInteger(section), "Check the section in Canvas.")
    const { s, member } = await verifySection(id, section, t)
    const role = roster.find((r) => r.id === t.enrollment)!.role_id
    check(!member || member.role_id === role, "Teacher role changed.")
    check(
      s.restrict_enrollments_to_section_dates && s.end_at && s.start_at,
      "Section dates are not restricted. Review in Canvas.",
    )
    check(Date.parse(s.end_at) <= Date.parse(end_at), "The current deadline is later. No changes made.")
    if (Date.parse(s.end_at) < Date.parse(end_at)) {
      await write("/sections/" + section, "PUT", { course_section })
    }
    async function readback() {
      const result = await verifySection(id, section!, t!)
      check(
        result.s.restrict_enrollments_to_section_dates &&
          Date.parse(result.s.end_at!) === Date.parse(end_at) &&
          Date.parse(result.s.start_at!) <= Date.parse(start_at),
        "Section dates could not be confirmed.",
      )
      return result.member
    }
    if (!(await readback())) {
      await write("/sections/" + section + "/enrollments", "POST", {
        enrollment: {
          user_id: t.id,
          type: "TeacherEnrollment",
          role_id: role,
          enrollment_state: "active",
          notify: false,
        },
      })
    }
    const verified = await readback()
    check(verified && verified.role_id === role, "Instructor enrollment could not be confirmed.")
    return {
      receipt: [
        "Section access verified. Grade editing not verified.",
        view.name + " (#" + id + ")",
        t.name + " (#" + t.id + ")",
        t.source + " → " + t.target + " (#" + section + ")",
        "Enrollment #" + verified.id + " · through " + deadline + " 11:59 PM " + view.zone,
        "Canvas user #" + view.actor + " · " + new Date().toISOString(),
      ].join("\n"),
    }
  } finally {
    busy.delete(id)
  }
}
