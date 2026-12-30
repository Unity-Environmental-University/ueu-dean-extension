// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://unityenvironmentaluniversity.lightning.force.com/"}
import { expect, it, vi } from "vitest"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import { watchCourseSettings } from "../content/course-settings"
import { CourseOfferingView } from "./CourseOfferingView"
import { tabHint } from "../grading"
import { state } from "../content/core"

const send = vi.hoisted(() => vi.fn())
vi.mock("webextension-polyfill", () => ({
  default: { runtime: { sendMessage: send }, storage: { local: { get: vi.fn() } } },
}))
it("places one control next to course status and removes it outside Settings", async () => {
  send.mockResolvedValue(true)
  history.pushState({}, "", "/courses/180/settings")
  document.body.innerHTML = '<div id="right-side"><div id="course_status"></div></div>'
  const stop = watchCourseSettings()
  expect(document.querySelectorAll("#course_status #ueu-dean-course-access")).toHaveLength(1)
  document.getElementById("course_status")!.remove()
  await waitFor(() =>
    expect(document.querySelector("#right-side > #ueu-dean-course-access")).toBeTruthy(),
  )
  history.pushState({}, "", "/courses/180/grades")
  window.dispatchEvent(new PopStateEvent("popstate"))
  expect(document.querySelector("#ueu-dean-course-access")).toBeNull()
  stop()
})
it("explains the disabled button on Course Offering when Canvas is closed", async () => {
  send.mockResolvedValue(false)
  state.offeringData = { canvasCourseId: "180", students: [], offeringName: "Test course" } as any
  const view = render(() => <CourseOfferingView />)
  const button = view.getByRole("button", { name: "Extend grading access" }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(button.parentElement?.title).toBe(tabHint)
  fireEvent.click(button)
  expect(send.mock.calls.some(([m]) => m.type === "grading-access")).toBe(false)
  view.unmount()
})
it("opens a review from the Settings sidebar without submitting an enrollment", async () => {
  send.mockClear()
  send.mockImplementation(async ({ type }) =>
    type === "grading-tab"
      ? true
      : {
          actor: 12,
          course: 180,
          name: "Synthetic course",
          zone: "America/New_York",
          today: "2026-12-30",
          start: "2026-12-29",
          teachers: [
            {
              id: 32,
              enrollment: 94,
              role: 4,
              name: "Lab teacher",
              source: "Original (#68)",
              target: "Instructor access · 180 · 32",
              section: 69,
              since: "2026-12-25T05:00:00Z",
              until: "2026-12-30T04:59:00Z",
            },
          ],
        },
  )
  history.pushState({}, "", "/courses/180/settings")
  document.body.innerHTML = '<div id="right-side"></div>'
  const stop = watchCourseSettings()
  try {
    const shadow = document.querySelector("#ueu-dean-course-access")!.shadowRoot!
    const button = shadow.querySelector("button")!
    await waitFor(() => expect(button.disabled).toBe(false))
    const dialog = shadow.querySelector("dialog")!
    dialog.showModal = () => dialog.setAttribute("open", "")
    button.click()
    await waitFor(() => expect(shadow.querySelector("select")).toBeTruthy())
    fireEvent.change(shadow.querySelector("select")!, { target: { value: "94" } })
    expect(dialog.textContent).toContain("Reuse instructor-only section")
    const confirm = dialog.querySelector("footer button:last-child") as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.input(dialog.querySelector("input")!, { target: { value: "2027-01-04" } })
    expect(confirm.disabled).toBe(false)
    expect(send.mock.calls.filter(([m]) => m.type === "grading-access")).toEqual([
      [{ type: "grading-access", input: { course: 180 } }],
    ])
  } finally {
    stop()
  }
})
