// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { fetchJson } from "@ueu/canvas-alkahest"
import { Popup } from "./Popup"

vi.mock("webextension-polyfill", () => ({ default: {} }))
vi.mock("@ueu/canvas-alkahest", () => ({
  fetchJson: vi.fn(async (path: string) => path === "/api/v1/accounts" ? [{ id: 7 }] : []),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it.each([
  ["Instructors", "Taylor", "teacher"],
  ["Instructors", "instructor42@example.test", "teacher"],
  ["Students", "student42@example.test", "student"],
  ["Courses", "Animation", null],
])("keeps %s selected while typing %s", async (label, query, enrollment) => {
  render(() => <Popup />)
  fireEvent.click(screen.getByRole("button", { name: label }))
  fireEvent.input(screen.getByRole("textbox"), { target: { value: query } })
  fireEvent.click(screen.getByRole("button", { name: "Go" }))
  await waitFor(() => {
    const path = vi.mocked(fetchJson).mock.calls.at(-1)?.[0]
    const request = new URL(String(path), "https://canvas.test")
    expect(request.pathname).toBe("/api/v1/accounts/7/" + (enrollment ? "users" : "courses"))
    expect(request.searchParams.get("enrollment_type")).toBe(enrollment)
    expect(request.searchParams.get("search_term")).toBe(query)
  })
})
