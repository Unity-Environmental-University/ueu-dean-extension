import { expect, it, vi } from "vitest"
import { previewManifest, origin } from "../../build/preview"
import production from "../../manifest.json"

it("keeps local permissions and assets separate from the production manifest", () => {
  const local = previewManifest(production.version)
  expect(local.name).not.toBe(production.name)
  expect(local.action.default_icon).toEqual(local.icons)
  expect(local.host_permissions).toEqual(["http://127.0.0.1/*"])
  expect(local.content_scripts[0].matches).toEqual(local.host_permissions)
  expect(local.content_scripts[0].include_globs).toEqual(["http://127.0.0.1:8900/courses/*"])
  expect(local.permissions).toEqual(["cookies"])
  expect(local).not.toHaveProperty("key")
  expect(local).not.toHaveProperty("commands")
  expect(production.content_scripts[0].matches).toEqual([
    "https://*.salesforce.com/*", "https://*.force.com/*", "https://unity.instructure.com/*",
  ])
})

const getTab = vi.hoisted(() => vi.fn())
const listener = vi.hoisted(() => vi.fn())
vi.mock("webextension-polyfill", () => ({ default: { tabs: { get: getTab }, runtime: { onMessage: { addListener: listener } } } }))
vi.mock("../constants", () => ({ LOCAL_PREVIEW: true, CANVAS_URL: "http://127.0.0.1:8900" }))
vi.mock("../background/grading", () => ({ grading: vi.fn(async (_input, verifyPage) => {
  await verifyPage()
  return "review"
}), hasCanvasTab: vi.fn() }))

it("accepts only matching local course settings requests from the top frame", async () => {
  await import("./background")
  const receive = listener.mock.calls[0][0]
  const message = { type: "grading-access", input: { course: 180 } }
  const sender = (url: string) => ({ tab: { id: 7, url }, frameId: 0 })
  const path = "/courses/180/settings"
  for (const host of ["https://unity.instructure.com", "http://127.0.0.1:8901", "https://example.force.com"]) {
    expect(receive(message, sender(host + path))).toBeUndefined()
  }
  expect(receive(message, sender(origin + "/courses/181/settings"))).toBeUndefined()
  expect(receive(message, { ...sender(origin + path), frameId: 1 })).toBeUndefined()
  expect(receive({ type: "sf-api" }, sender(origin + path))).toBeUndefined()
  getTab.mockResolvedValue({ url: origin + path })
  expect(await receive(message, sender(origin + path))).toBe("review")
  getTab.mockResolvedValue({ url: origin + "/courses/181/settings" })
  expect(await receive(message, sender(origin + path))).toEqual({ error: "Course page changed." })
})
