import { isId, isRecord, isText } from "../values"
import type { CourseDates, SectionDates, Term } from "./expiry"

export interface Section extends SectionDates {
  id: number
  name: string
  course_id: number
  total_students?: number
}

export interface Enrollment {
  id: number
  user_id: number
  course_id: number
  course_section_id: number
  user?: { name: string }
  type: string
  role: string
  role_id: number
  enrollment_state: string
  limit_privileges_to_course_section?: boolean
  start_at?: string | null
  end_at?: string | null
}

export interface Course extends CourseDates {
  id: number
  name: string
  time_zone: string
  workflow_state: string
}

function hasDates(value: unknown): boolean {
  return isRecord(value) && (value.start_at === null || isText(value.start_at)) &&
    (value.end_at === null || isText(value.end_at))
}

export function isCourse(value: unknown): value is Course {
  return isRecord(value) && isId(value.id) && isText(value.name) && isText(value.time_zone) &&
    isText(value.workflow_state) && isId(value.root_account_id) && isId(value.enrollment_term_id) &&
    typeof value.restrict_enrollments_to_course_dates === "boolean" && hasDates(value)
}

export function isTerm(value: unknown): value is Term {
  if (!isRecord(value) || !isId(value.id) || !isText(value.workflow_state) ||
      !isRecord(value.overrides) || !hasDates(value)) return false
  const override = value.overrides.TeacherEnrollment
  return override === undefined || hasDates(override)
}

export function isSection(value: unknown): value is Section {
  if (!isRecord(value) || !isId(value.id) || !isId(value.course_id) || !isText(value.name)) return false
  const restriction = value.restrict_enrollments_to_section_dates
  const count = value.total_students
  return (count === undefined || count === 0 || isId(count)) &&
    (restriction === null || typeof restriction === "boolean") && hasDates(value)
}

export function isEnrollment(value: unknown): value is Enrollment {
  if (!isRecord(value) || !isId(value.id) || !isId(value.user_id) || !isId(value.course_id) || !isId(value.course_section_id) ||
      !isId(value.role_id) || !isText(value.type) || !isText(value.role) || !isText(value.enrollment_state)) return false
  const user = value.user
  const limited = value.limit_privileges_to_course_section
  return (user === undefined || (isRecord(user) && isText(user.name) && (user.id === undefined || user.id === value.user_id))) &&
    (limited === undefined || typeof limited === "boolean") &&
    (value.start_at == null || isText(value.start_at)) && (value.end_at == null || isText(value.end_at))
}
