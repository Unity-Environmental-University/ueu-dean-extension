/**
 * Student courses — transforms Canvas API responses into term-grouped course views.
 *
 * Telos: turn a flat Canvas course list into the term-grouped,
 *   most-recent-first shape the Account view renders, with a per-term
 *   snapshot score an advisor can read at a glance.
 * Arete: termAverage is equal-weighted by design, not credit-weighted —
 *   it answers "how is this student doing right now across what
 *   they're taking," not a GPA proxy; every function stays pure so the
 *   transform is trivially testable against fixture data.
 *
 * Pure data layer. No side effects, no API calls, no DOM.
 */

export interface CanvasTerm {
  id: number
  name: string
  start_at: string | null
  end_at: string | null
}

export interface CanvasEnrollment {
  type: string
  enrollment_state: string
  computed_current_score: number | null
  computed_final_score: number | null
  computed_current_grade: string | null
  computed_final_grade: string | null
  last_activity_at: string | null
}

export interface CanvasCourse {
  id: number
  name: string
  course_code: string
  enrollment_term_id: number
  term?: CanvasTerm
  enrollments?: CanvasEnrollment[]
}

export interface CourseView {
  courseId: number
  name: string
  courseCode: string
  currentScore: number | null
  finalScore: number | null
  currentGrade: string | null
  finalGrade: string | null
  enrollmentState: string
  lastActivityAt: string | null
}

export interface TermGroup {
  termId: number
  termName: string
  startAt: string | null
  endAt?: string | null
  courses: CourseView[]
}

/** Extract the student enrollment from a course's enrollments array */
function studentEnrollment(course: CanvasCourse): CanvasEnrollment | null {
  if (!course.enrollments?.length) return null
  const students = course.enrollments.filter(e => e.type === "StudentEnrollment" || e.type === "student")
  return students.length === 1 ? students[0] : null
}

/** Transform a single Canvas course into a CourseView */
export function toCourseView(course: CanvasCourse): CourseView {
  const enrollment = studentEnrollment(course)
  return {
    courseId: course.id,
    name: course.name,
    courseCode: course.course_code,
    currentScore: enrollment?.computed_current_score ?? null,
    finalScore: enrollment?.computed_final_score ?? null,
    currentGrade: enrollment?.computed_current_grade ?? null,
    finalGrade: enrollment?.computed_final_grade ?? null,
    enrollmentState: enrollment?.enrollment_state ?? "unknown",
    lastActivityAt: enrollment?.last_activity_at ?? null,
  }
}

/** Group courses by term, sorted by term start date (most recent first) */
export function groupByTerm(courses: CanvasCourse[]): TermGroup[] {
  const groups = new Map<number, TermGroup>()

  for (const course of courses) {
    const termId = course.term?.id ?? course.enrollment_term_id
    const existing = groups.get(termId)

    if (existing) {
      existing.courses.push(toCourseView(course))
    } else {
      groups.set(termId, {
        termId,
        termName: course.term?.name ?? `Term ${termId}`,
        startAt: course.term?.start_at ?? null,
        endAt: course.term?.end_at ?? null,
        courses: [toCourseView(course)],
      })
    }
  }

  // Sort terms: most recent first (by start_at, nulls last)
  const sorted = [...groups.values()].sort((a, b) => {
    if (!a.startAt && !b.startAt) return 0
    if (!a.startAt) return 1
    if (!b.startAt) return -1
    return b.startAt.localeCompare(a.startAt)
  })

  // Sort courses within each term alphabetically by name
  for (const group of sorted) {
    group.courses.sort((a, b) => a.name.localeCompare(b.name))
  }

  return sorted
}

/** Is this term likely "current" based on dates? */
export function isCurrentTerm(term: TermGroup, now: Date = new Date()): boolean {
  if (!term.startAt) return false
  const start = new Date(term.startAt)
  // If term has started and either has no end or hasn't ended yet
  return start <= now && (!term.endAt || now < new Date(term.endAt))
}

/** Most recent last_activity_at across all courses in all terms */
export function overallLda(termGroups: TermGroup[]): string | null {
  let latest: string | null = null
  for (const term of termGroups) {
    for (const course of term.courses) {
      if (course.lastActivityAt) {
        if (!latest || course.lastActivityAt > latest) latest = course.lastActivityAt
      }
    }
  }
  return latest
}


/**
 * Compute a term snapshot — the average of non-null current scores across
 * the term's courses. Used by AccountView to give the advisor a per-term
 * "how is this term going" number at a glance.
 *
 * Deliberately NOT credit-weighted: the use case is the snapshot, not a
 * GPA proxy. Equal weighting answers "is this student averaging X% across
 * what they're taking right now," which is what the advisor wants to see
 * before they decide whether to dig deeper. (Credit data isn't carried on
 * TermGroup either; adding credit-weighting would require a different
 * data source.)
 */
export function termAverage(term: TermGroup): number | null {
  const scores = term.courses
    .map(c => c.currentScore)
    .filter((s): s is number => s !== null)
  if (scores.length === 0) return null
  return scores.reduce((sum, s) => sum + s, 0) / scores.length
}
