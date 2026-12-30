// @vitest-environment jsdom
import { it, expect, vi } from "vitest"
import { render, fireEvent, waitFor } from "@solidjs/testing-library"
import { state } from "../content/core"
import { Overlay } from "./Overlay"

const send = vi.hoisted(() => vi.fn(async (_message: unknown) => ({})))
vi.mock("webextension-polyfill", () => ({
  default: { storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } }, runtime: { sendMessage: send, getManifest: () => ({ version: "test" }), getURL: () => "about:blank" } },
}))
vi.mock("../content/permissions", () => ({
  getPermissions: async () => ({ sfApi: true }),
  getSettings: async () => ({ supportCanvasId: "9" }),
}))

it("the overlay clipboard, support button and Case report exclude private fields", async () => {
  vi.stubGlobal("__BUILD_HASH__", "test")
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ version: "test" })))
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  state.page = { objectType: "Case", recordId: "PrivateMarker" }
  state.error = "PrivateMarker"
  state.diagnostics = [{ type: "student-unresolved", detail: "PrivateMarker" }]
  const view = render(() => <Overlay />)
  fireEvent.click(view.getByTitle("UEU Dean Tools"))
  fireEvent.click(await view.findByText("Report issue"))
  fireEvent.click(view.getByText("Copy diagnostic"))
  fireEvent.click(view.getByText("Send diagnostic"))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
  expect(writeText).toHaveBeenCalledTimes(1)
  const body = writeText.mock.calls[0][0]
  expect(body).toContain("student-unresolved: 1")
  expect(body).not.toContain("PrivateMarker")
  for (const [message] of send.mock.calls) {
    expect(message).toMatchObject({ type: "canvas-message", body })
    expect(JSON.stringify(message)).not.toContain("PrivateMarker")
  }
  view.unmount()
  vi.unstubAllGlobals()
})
