import { it, expect, vi } from "vitest"
import { verifyOffering } from "./offering"
import { nextCanvasPath } from "../pagination"

it("binds the offering, host and course and checks for navigation during readback", async () => {
  const origin = "https://demo.lightning.force.com"
  const input = { origin, offeringId: "A", course: 21 }
  const a = origin + "/lightning/r/CourseOffering/A/view"
  const b = origin + "/lightning/r/CourseOffering/B/view"
  const read = vi.fn(async () => ({ Id: "A", Canvas_Course_ID__c: "21" }))
  await verifyOffering(input, async () => a, read)
  expect(read).toHaveBeenCalledWith("demo.lightning.force.com", "/sobjects/CourseOffering/A")
  for (const wrong of [b, a.replace("demo", "another")]) {
    await expect(verifyOffering(input, async () => wrong, read)).rejects.toThrow()
  }
  await expect(verifyOffering({ ...input, course: 22 }, async () => a, read)).rejects.toThrow()
  const url = vi.fn().mockResolvedValueOnce(a).mockResolvedValueOnce(b)
  await expect(verifyOffering(input, url, read)).rejects.toThrow()
})

it("preserves pagination bookmarks on the same endpoint only", () => {
  const origin = "https://canvas.invalid"
  const path = "/api/v1/courses/1/enrollments"
  const next = (url: string) => nextCanvasPath('<' + url + '>; rel="next"', origin, path)
  expect(next(origin + path + "?page=bookmark%2B42")).toBe(path + "?page=bookmark%2B42")
  expect(() => next("https://other.invalid" + path)).toThrow()
  expect(() => next(origin + "/api/v1/courses/2/enrollments")).toThrow()
})
