import { boundary, tabHint, type Confirmation, type Request, type Review, type Receipt, type Teacher } from "../grading"
import { isId, isRecord } from "../values"
import { gradingClient, hasCanvasTab, type GradingClient } from "./grading-client"
import { isEnrollment, isSection } from "./grading-data"
import { review, isUnrestrictedTeacher, states } from "./grading-review"

export { hasCanvasTab }

export interface GradingAccess {
  /** A read returns eligible teachers. Confirmation rechecks the selection and verifies section membership. */
  run(input: Request, verifySource?: () => Promise<void>): Promise<Review | Receipt>
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason)
}

function confirmedTeacher(input: Confirmation, current: Review): Teacher {
  const original = input.review
  const previous = original.teachers.find(item => item.enrollment === input.enrollment)
  const teacher = current.teachers.find(item => item.enrollment === input.enrollment)
  const sameCourse = original.actor === current.actor && original.course === current.course &&
    original.zone === current.zone && original.today === current.today && original.name === current.name &&
    original.start === current.start
  check(sameCourse && previous && teacher && teacher.id === previous.id && teacher.role === previous.role &&
    teacher.name === previous.name && teacher.source === previous.source && teacher.target === previous.target &&
    teacher.section === previous.section && teacher.member === previous.member &&
    teacher.since === previous.since && teacher.until === previous.until,
    "Course or instructor changed. Review again.")
  return teacher
}

async function verifySection(client: GradingClient, course: Review["course"], id: number, teacher: Teacher) {
  const path = "/sections/" + id
  const section = await client.read(path + "?include[]=total_students")
  check(isSection(section) && section.course_id === course && section.name === teacher.target &&
    section.id === id && section.total_students === 0,
    "Section identity or student count could not be verified.")
  check(section.restrict_enrollments_to_section_dates && section.end_at && section.start_at,
    "Section dates are not restricted. Review in Canvas.")
  const members = await client.list(path + "/enrollments?" + states, isEnrollment)
  const [member] = members
  const expectedTeacher = member && isUnrestrictedTeacher(member) && member.user_id === teacher.id &&
    member.course_id === course && member.role_id === teacher.role && member.course_section_id === id
  check(!members.length || (members.length === 1 && expectedTeacher),
    "This section has other or restricted enrollments. Review it in Canvas.")
  return { start: Date.parse(section.start_at), end: Date.parse(section.end_at), member: members.at(0) }
}

async function extend(client: GradingClient, input: Confirmation, current: Review): Promise<Receipt> {
  const teacher = confirmedTeacher(input, current)
  const { course, deadline } = input
  check(/^\d{4}-\d\d-\d\d$/.test(deadline) && deadline >= current.today, "Choose a valid deadline.")
  const start = boundary(current.start, "00:00", current.zone)
  const end = boundary(deadline, "23:59", current.zone)
  const sectionBody = { course_section: {
    name: teacher.target, start_at: start, end_at: end, restrict_enrollments_to_section_dates: true,
  } }

  let section = teacher.section
  if (!section) {
    const created = await client.write("/courses/" + course + "/sections", "POST", sectionBody)
    check(isRecord(created) && isId(created.id), "Check the section in Canvas.")
    section = created.id
  }
  const before = await verifySection(client, course, section, teacher)
  const changed = "Section membership changed. Review again."
  check(before.member?.id === teacher.member, changed)
  const expectedStart = teacher.since ? Date.parse(teacher.since) : Date.parse(start)
  const expectedEnd = teacher.until ? Date.parse(teacher.until) : Date.parse(end)
  check(before.start === expectedStart && before.end === expectedEnd, "Section dates changed. Review again.")
  check(before.end <= Date.parse(end), "The current deadline is later. No changes made.")
  const changeDates = before.end < Date.parse(end) || (!before.member && before.start !== Date.parse(start))
  if (changeDates) await client.write("/sections/" + section, "PUT", sectionBody)
  const verifiedStart = changeDates ? Date.parse(start) : expectedStart

  const readback = async (id: number) => {
    const result = await verifySection(client, course, id, teacher)
    check(result.end === Date.parse(end) && result.start === verifiedStart,
      "Section dates could not be confirmed.")
    return result.member
  }
  let verified = await readback(section)
  check(verified?.id === before.member?.id, changed)
  if (!verified) {
    const created = await client.write("/sections/" + section + "/enrollments", "POST", {
      enrollment: {
        user_id: teacher.id, type: "TeacherEnrollment", role_id: teacher.role,
        enrollment_state: "active", notify: false,
      },
    })
    check(isRecord(created) && isId(created.id), "Check the enrollment in Canvas.")
    verified = await readback(section)
    check(verified?.id === created.id, changed)
  }
  check(verified, "Instructor enrollment could not be confirmed.")
  return {
    receipt: [
      "Section access verified. Grade editing not verified.",
      current.name + " (#" + course + ")",
      teacher.name + " (#" + teacher.id + ")",
      teacher.source + " → " + teacher.target + " (#" + section + ")",
      "Enrollment #" + verified.id + " · through " + deadline + " 11:59 PM " + current.zone,
      "Canvas user #" + current.actor + " · " + new Date().toISOString(),
    ].join("\n"),
  }
}

const busy = new Set<Review["course"]>()
export const grading: GradingAccess["run"] = async (input, verifySource = async () => {}) => {
  await verifySource()
  check(isId(input.course), "Missing Canvas course.")
  check(await hasCanvasTab(), tabHint)
  const client = gradingClient(verifySource, input.review?.actor)
  if (!input.review) return review(client, input.course)
  check(!busy.has(input.course), "An update is in progress. Check again shortly.")
  busy.add(input.course)
  try {
    return await extend(client, input, await review(client, input.course))
  } finally {
    busy.delete(input.course)
  }
}
