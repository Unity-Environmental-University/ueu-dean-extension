export const tabHint = "You must have a Canvas tab open"
export type Teacher = {
  id: number
  name: string
  source: string
  enrollment: number
  target: string
  section?: number
  until?: string
}
export type Review = {
  actor: number
  course: number
  name: string
  zone: string
  today: string
  start: string
  teachers: Teacher[]
}
export type Request = { course: number; origin?: string; offeringId?: string; review?: Review; enrollment?: number; deadline?: string }

export function localDay(zone: string, date = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(date)
}

// Convert each boundary separately so DST changes don't shift midnight or the deadline.
export function boundary(day: string, clock: "00:00" | "23:59", zone: string) {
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
