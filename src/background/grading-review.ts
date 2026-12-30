import { localDay, type Review, type Teacher } from "../grading"
import { isId, isRecord } from "../values"
import { accessExpired, type Term } from "./expiry"
import type { GradingClient } from "./grading-client"
import { isCourse, isEnrollment, isSection, isTerm, type Course, type Enrollment, type Section } from "./grading-data"

export const states = ["active", "invited", "creation_pending", "inactive", "completed", "deleted", "rejected"]
  .map((s) => "state[]=" + s)
  .join("&")
export const isUnrestrictedTeacher = (enrollment: Enrollment) =>
  enrollment.type === "TeacherEnrollment" &&
  enrollment.role === "TeacherEnrollment" &&
  enrollment.enrollment_state === "active" &&
  enrollment.limit_privileges_to_course_section === false &&
  !enrollment.start_at &&
  !enrollment.end_at


function canReuse(section: Section, course: Course["id"]) {
  if (section.course_id !== course || !section.restrict_enrollments_to_section_dates ||
      !section.start_at || !section.end_at) return false
  const start = Date.parse(section.start_at)
  return start <= Date.now() && start < Date.parse(section.end_at)
}

function eligibleTeachers(course: Course, term: Term, sections: Section[], roster: Enrollment[], actor: Review["actor"]) {
  const teachers: Teacher[] = []
  for (const enrollment of roster) {
    if (!isUnrestrictedTeacher(enrollment) || enrollment.user_id === actor || !enrollment.user?.name || !enrollment.role_id) continue
    const source = sections.find((s) => s.id === enrollment.course_section_id)
    const target = "Instructor access · " + course.id + " · " + enrollment.user_id
    const matches = sections.filter((s) => s.name === target)
    if (
      (matches[0] && matches[0].total_students !== 0) ||
      !source || source.course_id !== course.id ||
      !accessExpired(course, source, term) ||
      /^Instructor access · /.test(source.name) ||
      matches.length > 1
    )
      continue
    const section = matches[0]
    if (section && !canReuse(section, course.id)) continue
    const assignments = roster.filter(other =>
      other.user_id === enrollment.user_id && other.id !== enrollment.id && other.enrollment_state !== "deleted")
    const [member] = assignments
    if (assignments.length > 1 || (member && (member.course_section_id !== section?.id ||
      !isUnrestrictedTeacher(member) || member.role_id !== enrollment.role_id))) continue
    teachers.push({
      id: enrollment.user_id,
      name: enrollment.user.name,
      source: source.name + " (#" + source.id + ")",
      enrollment: enrollment.id,
      role: enrollment.role_id,
      target,
      section: section?.id,
      member: member?.id,
      since: section?.start_at || undefined,
      until: section?.end_at || undefined,
    })
  }
  return teachers
}

async function teacherTerm(client: GradingClient, course: Course): Promise<Term> {
  const manual = "Cannot verify teacher term dates. Review access manually in Canvas."
  const path = `/accounts/${course.root_account_id}/terms/${course.enrollment_term_id}?include[]=overrides`
  const term = await client.read(path).catch(() => { throw new Error(manual) })
  if (!isTerm(term) || term.id !== course.enrollment_term_id) throw new Error(manual)
  return term
}

/** Read fresh permissions and original teaching assignments on both review and confirmation. */
export async function review(client: GradingClient, id: Review["course"]): Promise<Review> {
  const path = "/courses/" + id
  const [actor, course, rights] = await Promise.all([
    client.read("/users/self"), client.read(path), client.read(path + "/permissions"),
  ])
  if (!isRecord(actor) || !isId(actor.id) || !isCourse(course) ||
      course.id !== id || course.workflow_state !== "available") {
    throw new Error("Check the course status and time zone. Manually concluded courses require review.")
  }
  if (!isRecord(rights) || rights.read_roster !== true || rights.manage_sections_add !== true ||
      rights.manage_sections_edit !== true || rights.add_teacher_to_course !== true) {
    throw new Error("Canvas section and teacher enrollment permissions are required.")
  }
  const term = await teacherTerm(client, course)
  const sections = await client.list(path + "/sections?include[]=total_students", isSection)
  const roster = await client.list(path + "/enrollments?type[]=TeacherEnrollment&" + states, isEnrollment)
  if (roster.some(row => row.course_id !== id)) throw new Error("Canvas roster belongs to another course.")
  const today = localDay(course.time_zone)
  const start = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
  return {
    actor: actor.id, course: id, name: course.name, zone: course.time_zone, today, start,
    teachers: eligibleTeachers(course, term, sections, roster, actor.id),
  }
}
