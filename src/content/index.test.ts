// @vitest-environment jsdom
import { expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  state: { accountData: { canvasUserId: "8" }, loading: false },
  startWatching: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock("./core", () => mocks)
vi.mock("./overlay", () => ({ mountOverlay: vi.fn() }))
vi.mock("./course-settings", () => ({ watchCourseSettings: vi.fn() }))

it("mounts once and leaves loaded Account data intact through the old retry period", async () => {
  vi.useFakeTimers()
  try {
    history.replaceState({}, "", "/lightning/r/Account/001A/view")
    await import("./index")
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.startWatching).toHaveBeenCalledTimes(1)
    expect(mocks.refresh).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})
