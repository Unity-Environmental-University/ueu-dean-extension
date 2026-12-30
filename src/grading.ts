import { isId, isRecord, isText } from "./values"

export const tabHint = "You must have a Canvas tab open"

/** Calendar day in the course time zone, e.g. 2027-01-04. */
export type CourseDay = string
export type CourseNumber = number
export type EnrollmentNumber = number
export type SectionNumber = number
export type UserNumber = number

export interface Teacher {
  id: UserNumber
  name: string
  source: string
  /** Existing teaching assignment chosen by the dean. */
  enrollment: EnrollmentNumber
  role: number
  target: string
  /** Absent when a new instructor-only section is required. */
  section?: SectionNumber
  member?: EnrollmentNumber
  since?: string
  until?: string
}

export interface Review {
  actor: UserNumber
  course: CourseNumber
  name: string
  zone: string
  today: CourseDay
  start: CourseDay
  teachers: Teacher[]
}

interface CourseSource {
  course: Review["course"]
  origin?: string
  offeringId?: string
}

export interface Confirmation extends CourseSource {
  review: Review
  enrollment: Teacher["enrollment"]
  deadline: CourseDay
}

export type Request = (CourseSource & { review?: never }) | Confirmation
export interface Receipt { receipt: string }

function isTeacher(value: unknown): value is Teacher {
  return isRecord(value) && isId(value.id) && isId(value.enrollment) && isId(value.role) &&
    isText(value.name) && isText(value.source) && isText(value.target) &&
    (value.member === undefined || (isId(value.section) && isId(value.member))) &&
    (value.section === undefined
      ? value.since === undefined && value.until === undefined
      : isId(value.section) && isText(value.since) && isText(value.until))
}

export function isReview(value: unknown): value is Review {
  return isRecord(value) && isId(value.actor) && isId(value.course) && isText(value.name) &&
    isText(value.zone) && isText(value.today) && isText(value.start) &&
    Array.isArray(value.teachers) && value.teachers.every(isTeacher)
}

export function isGradingRequest(value: unknown): value is Request {
  if (!isRecord(value) || !isId(value.course)) return false
  if (value.origin !== undefined || value.offeringId !== undefined) {
    if (!isText(value.origin) || !isText(value.offeringId)) return false
  }
  if (value.review === undefined) return value.enrollment === undefined && value.deadline === undefined
  return isReview(value.review) && value.course === value.review.course &&
    isId(value.enrollment) && isText(value.deadline)
}

export function localDay(zone: string, date = new Date()): CourseDay {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(date)
}

// Convert each boundary separately so DST changes don't shift midnight or the deadline.
export function boundary(day: CourseDay, clock: "00:00" | "23:59", zone: string) {
  const target = Date.parse(day + "T" + clock + ":00Z")
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    dateStyle: "short",
    timeStyle: "medium",
    hourCycle: "h23",
  })
  let time = target
  for (let i = 0; i < 3; i++) {
    const wall = fmt.format(new Date(time)).replace(" ", "T")
    if (wall === day + "T" + clock + ":00") return new Date(time).toISOString()
    time += target - Date.parse(wall + "Z")
  }
  throw new Error("Check the course time zone and date.")
}
