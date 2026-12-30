// @vitest-environment jsdom
/**
 * Tests for core.ts — the navigation dispatch heart of the extension.
 *
 * This file had zero test coverage before this change, despite being the
 * one place a wrong-student symptom (state.page mismatched with
 * state.caseData) would actually surface: it owns the "which record am I
 * on, did I already load it" decision that every loader depends on.
 *
 * Written as part of investigating a wrong-student-loads bug reported by a
 * single user, sticky to their machine, with no clean repro (FERPA blocks a
 * real one). These tests use only synthetic record IDs and data — no real
 * case/student data. They pin down two things:
 *
 * 1. The skip-reload guard in doNavigateInner correctly treats different
 *    record types as different pages, even when (hypothetically) recordId
 *    matched — Salesforce IDs are unique per org today, so this can't fire on real
 *    data, but the guard's own job is "is this the same page," and it
 *    should not silently trust half of that question.
 * 2. Navigating fast between two distinct records ends with state
 *    reflecting the last record's own data, never a mix of two records'
 *    data (the shape a wrong-student bug would take under a state-race).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ── Mocks ─────────────────────────────────────────────────────────────────

vi.mock("webextension-polyfill", () => ({
  default: {
    runtime: {
      getURL: (p: string) => `chrome-extension://test/${p}`,
      sendMessage: vi.fn().mockResolvedValue({}),
    },
    storage: {
      onChanged: { addListener: vi.fn() },
      local: {
        get: vi.fn().mockResolvedValue({ ueu_permissions: { sfApi: true } }),
        set: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
      },
    },
  },
}))

vi.mock("./observer", () => ({
  observeFields: vi.fn(),
  observeCaseComplete: vi.fn(),
}))

// Two synthetic Case records, each with a distinct fake "resolved student."
// IDs are made up (never real SF/Canvas identifiers).
const CASE_RECORDS: Record<string, Record<string, unknown>> = {
  CASE_AAA: {
    CaseNumber: "A-0001",
    Status: "Open",
    ContactId: "003AAA",
    Contact_Name__c: "Synthetic Student A",
    AccountId: "001AAA",
  },
  CASE_BBB: {
    CaseNumber: "B-0002",
    Status: "Open",
    ContactId: "003BBB",
    Contact_Name__c: "Synthetic Student B",
    AccountId: "001BBB",
  },
}

vi.mock("./sf/api", () => ({
  getRecord: vi.fn(async (objectType: string, id: string) => {
    if (objectType === "Case") return CASE_RECORDS[id] ?? {}
    if (objectType === "Account") {
      // Map each synthetic account to its own distinct Canvas user id.
      const map: Record<string, unknown> = {
        "001AAA": { Canvas_User_ID__pc: "CANVAS_A" },
        "001BBB": { Canvas_User_ID__pc: "CANVAS_B" },
      }
      return map[id] ?? {}
    }
    return {}
  }),
  describeObject: vi.fn(async () => new Map()),
  sfQuery: vi.fn(async () => ({ totalSize: 0, done: true, records: [] })),
  parseRecordUrl: (pathname: string) => {
    const match = pathname.match(/\/lightning\/r\/([^/]+)\/([a-zA-Z0-9_]+)\/view/)
    if (!match) return null
    return { objectType: match[1], recordId: match[2] }
  },
}))

// ── Test body ────────────────────────────────────────────────────────────

async function flush(times = 6) {
  for (let i = 0; i < times; i++) {
    await Promise.resolve()
    vi.advanceTimersByTime(600)
    await Promise.resolve()
  }
}

describe("core.ts navigation dispatch", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    window.history.pushState({}, "", "/lightning/r/Case/CASE_AAA/view")
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("resolves each of two back-to-back case navigations to its OWN student, never a mix", async () => {
    const core = await import("./core")
    core.startWatching()
    await flush()

    expect(core.state.caseData?.contactId).toBe("003AAA")

    // Navigate directly to a different Case record.
    window.history.pushState({}, "", "/lightning/r/Case/CASE_BBB/view")
    await flush()

    // The final state must match CASE_BBB throughout — page, case data, and
    // resolved contact/account must all agree with each other. A wrong-
    // student bug would show up here as state.page.recordId disagreeing
    // with state.caseData.contactId (i.e. a stale write landing after the
    // navigation moved on).
    expect(core.state.page?.recordId).toBe("CASE_BBB")
    expect(core.state.caseData?.contactId).toBe("003BBB")
    expect(core.state.caseData?.accountId).toBe("001BBB")
  })

  it("skip-reload guard does not fire across different object types sharing a recordId", async () => {
    // Regression guard for the recordId-only check that used to live in
    // doNavigateInner: confirms navigating from a Case page to a
    // (synthetically) same-recordId-but-different-objectType page is
    // treated as a real navigation, not silently skipped.
    const core = await import("./core")
    core.startWatching()
    await flush()
    expect(core.state.page?.objectType).toBe("Case")
    expect(core.state.caseData?.contactId).toBe("003AAA")

    // Same recordId text, different (synthetic) object type. Real Salesforce IDs
    // can't collide like this, but the guard should not rely on that being
    // true — it should look at both fields it claims to compare.
    window.history.pushState({}, "", "/lightning/r/CourseOffering/CASE_AAA/view")
    await flush()

    expect(core.state.page?.objectType).toBe("CourseOffering")
    // Case-specific state must have been cleared, not left over from the
    // previous Case page — clearAllPageState() is the sole authority here.
    expect(core.state.caseData).toBeNull()
  })
})

describe("pending lookup invalidation", () => {
  it.each(["/lightning/r/Case/CASE_BBB/view", "/lightning/page/home", "revoke"])(
    "drops a delayed Case after %s", async target => {
      vi.useFakeTimers()
      vi.resetModules()
      try {
        window.history.pushState({}, "", "/lightning/r/Case/CASE_AAA/view")
        const core = await import("./core")
        const api = await import("./sf/api")
        const browser = (await import("webextension-polyfill")).default
        let finish!: (value: unknown) => void
        vi.mocked(api.getRecord).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
        core.startWatching()
        await flush()
        expect(finish).toBeDefined()
        if (target === "revoke") {
          vi.mocked(browser.storage.local.get).mockResolvedValueOnce({})
          const changed = vi.mocked(browser.storage.onChanged.addListener).mock.calls.at(-1)![0]
          changed({ ueu_permissions: {} }, "local")
        } else window.history.pushState({}, "", target)
        await flush()
        finish(CASE_RECORDS.CASE_AAA)
        await flush()
        expect(core.state.caseData?.contactId ?? null).toBe(target.includes("BBB") ? "003BBB" : null)
        expect(core.state.caseRaw).not.toBe(CASE_RECORDS.CASE_AAA)
      } finally { vi.useRealTimers() }
    })
})
