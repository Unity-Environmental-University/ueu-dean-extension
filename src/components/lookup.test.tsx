// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest"
import { createSignal, Show } from "solid-js"
import { render } from "@solidjs/testing-library"
import { CourseOfferingView } from "./CourseOfferingView"
import { InstructorCard } from "./InstructorCard"
import { loadCourseOffering } from "../content/loaders/course-offering"
import { participants } from "../content/sf/participants"
import { state } from "../content/core"
import { diagnostic } from "./diagnostic"

const send = vi.hoisted(() => vi.fn())
vi.mock("webextension-polyfill", () => ({ default: { runtime: { sendMessage: send } } }))
const offeringId = "0xx000000000001"
const id = (prefix: string, n: number) => prefix + String(n).padStart(12, "0")
const roster = Array.from({ length: 13 }, (_, i) => ({
  id: i + 10, course_id: 100, user_id: i + 1, type: "StudentEnrollment", user: { name: "Fixture " + i },
}))
const contacts = roster.map(row => ({
  Id: id("003", row.user_id), AccountId: id("001", row.user_id), Canvas_User_ID__c: String(row.user_id),
}))
const people = contacts.map(c => ({
  Id: c.AccountId, PersonContactId: c.Id, Canvas_User_ID__pc: c.Canvas_User_ID__c,
}))
const page = (records: unknown[]) => ({ done: true, totalSize: records.length, records })
const schema = { fields: [
    { name: "hed__Contact__c", label: "Contact", referenceTo: ["Contact"] },
    { name: "CourseOfferingId", label: "Offering", referenceTo: ["CourseOffering"] },
  ] }

beforeEach(() => {
  send.mockReset().mockResolvedValueOnce(schema)
})

async function load() {
  // Use a fresh metadata cache per test, as on a fresh Salesforce page.
  vi.resetModules()
  const { describeObject, sfQuery } = await import("../content/sf/api")
  return loadCourseOffering(offeringId, {
    isStale: () => false,
    getRecord: async <T,>() => ({ Name: "Fixture", Canvas_Course_ID__c: "100" } as T),
    participants: key => participants(key, { describeObject, sfQuery }),
    canvasFetch: async <T,>() => roster as T,
  })
}

it("renders verified Account hrefs through describe, two participant pages and Contact batch", async () => {
  const rows = contacts.map(c => ({ hed__Contact__c: c.Id }))
  send.mockResolvedValueOnce({
    done: false, records: rows.slice(0, 10), totalSize: 13, nextRecordsUrl: "/services/data/v59.0/query/abc-10",
  }).mockResolvedValueOnce({ done: true, records: rows.slice(10), totalSize: 13 })
    .mockResolvedValueOnce(page(contacts)).mockResolvedValueOnce(page(people))
  state.offeringData = await load()
  expect(decodeURIComponent(send.mock.calls[1][0].path)).toContain("SELECT hed__Contact__c FROM CourseOfferingParticipant")
  expect(send.mock.calls[2][0].path).toBe("/query/abc-10")
  expect(state.offeringData.error).toBeNull()
  const view = render(() => <CourseOfferingView />)
  const links = [...view.container.querySelectorAll(".ueu-roster-name a")]
  expect(links).toHaveLength(13)
  for (const link of links) {
    const i = Number(link.textContent!.split(" ")[1])
    expect(link.getAttribute("href")).toBe("/lightning/r/Account/" + people[i].Id + "/view")
  }
  view.unmount()
})

it("withholds links when Person Account verification is denied", async () => {
  send.mockResolvedValueOnce(page(contacts.map(c => ({ hed__Contact__c: c.Id }))))
    .mockResolvedValueOnce(page(contacts)).mockRejectedValueOnce(new Error("Denied"))
  state.offeringData = await load()
  expect(state.offeringData.error).toContain("no verified")
  const view = render(() => <CourseOfferingView />)
  expect(view.container.querySelectorAll(".ueu-roster-name a")).toHaveLength(0)
  view.unmount()
})

it("rejects an incomplete Salesforce page rather than treating it as an empty roster", async () => {
  send.mockResolvedValueOnce({ done: false, records: [], nextRecordsUrl: "https://example.invalid/" })
  const result = await load()
  expect(result.error).toContain("unavailable or incomplete")
  expect(result.error).not.toContain("mismatch")
  expect(result.students).toHaveLength(13)
})

it("omits names, IDs, raw errors and unrecognized event names from reports", () => {
  const report = diagnostic([{ type: "student-id-mismatch", detail: "PrivateName 1234567" },
    { type: "PrivateName", detail: "Case: 1234567" }], 13, true)
  expect(report).toContain("student-id-mismatch: 1")
  expect(report).not.toMatch(/PrivateName|1234567/)
})

it("reacts to late instructor identity without a remount", () => {
  const [person, setPerson] = createSignal({ name: "Fixture", email: null, canvasId: null as string | null })
  const view = render(() => <Show when={person()}>{p => <InstructorCard instructor={p()} canvas={null} />}</Show>)
  expect(view.container.querySelector("a")).toBeNull()
  setPerson({ ...person(), canvasId: "55" })
  expect(view.container.querySelector('a[href$="/users/55"]')).toBeTruthy()
  view.unmount()
})
