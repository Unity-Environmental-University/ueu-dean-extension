interface Dates {
  start_at: string | null
  end_at: string | null
}

export interface CourseDates extends Dates {
  root_account_id: number
  enrollment_term_id: number
  restrict_enrollments_to_course_dates: boolean
}

interface SectionDates extends Dates {
  restrict_enrollments_to_section_dates: boolean | null
}

export interface Term extends Dates {
  id: number
  workflow_state: string
  overrides: { TeacherEnrollment?: Dates }
}

function instant(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN
  return Date.parse(value)
}

function ended(dates: Dates, now: number) {
  const end = instant(dates.end_at)
  return end < now && (dates.start_at === null || instant(dates.start_at) < end)
}

// Canvas adds the teacher term window to the restricted section (or course)
// window. A raw active enrollment alone says nothing about participation dates.
export function accessExpired(course: CourseDates, source: SectionDates, term: Term, now = Date.now()) {
  if (term.id !== course.enrollment_term_id || term.workflow_state !== "active" ||
      !term.overrides || typeof term.overrides !== "object" || Array.isArray(term.overrides)) return false
  const teacher = term.overrides.TeacherEnrollment
  if ("TeacherEnrollment" in term.overrides && (!teacher || !("start_at" in Object(teacher)) || !("end_at" in Object(teacher)))) return false
  if (!ended({ start_at: teacher?.start_at ?? term.start_at, end_at: teacher?.end_at ?? term.end_at }, now)) return false

  // Even where a start is informational, never advance a future offering.
  for (const dates of [course, source, term]) {
    if (dates.start_at !== null && !(instant(dates.start_at) <= now)) return false
  }
  if (source.restrict_enrollments_to_section_dates === true) return ended(source, now)
  if (source.restrict_enrollments_to_section_dates !== false && source.restrict_enrollments_to_section_dates !== null) return false
  return course.restrict_enrollments_to_course_dates === false ||
    (course.restrict_enrollments_to_course_dates === true && ended(course, now))
}
