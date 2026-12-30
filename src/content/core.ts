/**
 * Core — the heart of the dean's tool.
 *
 * Telos: detect when the user navigates to a Salesforce record page,
 *   pick the right loader for that record type, wire it with the deps
 *   it needs (SF API, Canvas API, isStale, onUpdate), and let it run.
 *   Nothing else in the codebase decides "which loader runs when."
 * Arete: state is owned by state.ts, not here — core wires and
 *   dispatches but never holds. Navigation is re-entrancy-safe (the
 *   stale-token pattern lets superseded loaders bail without
 *   corrupting the next page's data). When you see logic here that
 *   isn't dispatch or wiring, it's drifted and belongs elsewhere.
 *
 * Watches the URL for record page navigation, dispatches loaders,
 * and wires dependencies. State lives in state.ts.
 */

import browser from "webextension-polyfill"
import { getRecord, parseRecordUrl, describeObject, sfQuery } from "./sf/api"
import { getPermissions } from "./permissions"
import { createDiagLog } from "./sf/resolve"
import { observeFields, observeCaseComplete } from "./observer"
import { loadAccountCourses } from "./loaders/account"
import { loadCase as loadCaseImpl } from "./case/load"
import { loadCourseOffering as loadCourseOfferingImpl } from "./loaders/course-offering"
import { loadAccountCases as loadAccountCasesImpl } from "./loaders/account-cases"
import { loadCanvasConversations } from "./loaders/canvas-messages"
import { participants } from "./sf/participants"
import {
  state, clearAllPageState,
  stale as tokenChanged, bumpNavToken, currentNavToken, applyPatch,
} from "./state"

// Re-export state and refresh for consumers
export { state } from "./state"

// ── Canvas API helpers ───────────────────────────────────────────────────────

function wrapContextError(e: unknown): never {
  if (String(e).includes("Extension context invalidated")) {
    throw new Error("Extension was reloaded — please refresh this page")
  }
  throw e
}

let activePath: string | null = null

function stale(token: number) {
  return tokenChanged(token) || activePath !== location.pathname
}

async function canvasFetch<T>(path: string, token: number): Promise<T> {
  const rows: unknown[] = []
  const paged = /\/(enrollments|courses|search_users)\?/.test(path)
  for (let page = 0; page < 100 && !stale(token); page++) {
    try {
      const result = await browser.runtime.sendMessage({ type: "canvas-api", path }) as {
        data: unknown; error?: string; next: string | null
      }
      if (result.error) throw new Error(result.error)
      if (!paged) return result.data as T
      if (!Array.isArray(result.data)) break
      rows.push(...result.data)
      if (!result.next) return rows as T
      path = result.next
    } catch (error) { wrapContextError(error) }
  }
  throw new Error("Incomplete Canvas result")
}

// ── Dep factories ────────────────────────────────────────────────────────────
//
// One factory (makeDeps) builds every dep any loader can ask for; each loader
// gets a narrowed view via its own tiny wrapper below, so which deps a given
// loader needs lives in ONE place per loader, not scattered as inline subsets.

function makeDeps(token: number) {
  const isStale = () => stale(token)
  function check() {
    if (isStale()) throw new Error("Page changed")
  }
  return {
    getRecord: async <T>(type: string, id: string) => { check(); return getRecord<T>(type, id) },
    sfQuery: <T>(query: string) => sfQuery<T>(query, isStale),
    describeObject: async (type: string) => { check(); return describeObject(type) },
    canvasFetch: <T>(path: string) => canvasFetch<T>(path, token),
    isStale,
    onUpdate: (patch: Parameters<typeof applyPatch>[0]) => {
      if (stale(token)) return        // drop writes from superseded navigations
      applyPatch(patch)
    },
    observeFields: (...args: Parameters<typeof observeFields>) => { if (!isStale()) observeFields(...args) },
    observeCaseComplete: (...args: Parameters<typeof observeCaseComplete>) => { if (!isStale()) observeCaseComplete(...args) },
  }
}

function makeCaseDeps(token: number) {
  return makeDeps(token)
}

function makeCourseOfferingDeps(token: number) {
  const deps = makeDeps(token)
  return { ...deps, participants: (id: string) => participants(id, deps) }
}

function makeAccountDeps(token: number) {
  const { getRecord, canvasFetch, isStale } = makeDeps(token)
  return { getRecord, canvasFetch, isStale }
}

function makeAccountCasesDeps(token: number) {
  const { sfQuery, isStale } = makeDeps(token)
  return { sfQuery, isStale }
}

function makeMessagesDeps(token: number) {
  const { canvasFetch, isStale } = makeDeps(token)
  return { canvasFetch, isStale }
}

// ── Loader wrappers ──────────────────────────────────────────────────────────

async function loadCaseWrapper(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate
  await loadCaseImpl(recordId, makeCaseDeps(token))
}

async function loadCourseOffering(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate
  const result = await loadCourseOfferingImpl(recordId, makeCourseOfferingDeps(token))

  if (stale(token)) return

  state.offeringData = result
  state.coRaw = result.coRaw
  state.diagnostics.push(...result.diagnostics)

  if (result.canvasCourseId) {
    state.canvas = {
      courseId: result.canvasCourseId,
      url: result.canvasCourseUrl!,
      enrollmentUrl: null,
      studentId: null,
      studentName: null,
      studentPronouns: null,
    }
  }

  if (result.error === "canvas-session-required") {
    state.studentError = result.error
  } else if (result.error) {
    state.error = result.error
  }

  state.loading = false
  state.notify()
}

async function loadTerm(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate
  try {
    const term = await getRecord<Record<string, unknown>>("Term", recordId)
    if (stale(token)) return
    const termLog = createDiagLog()
    termLog.pick(term, "Name")
    termLog.pick(term, "StartDate", "Start_Date__c", "hed__Start_Date__c")
    termLog.pick(term, "EndDate", "End_Date__c", "hed__End_Date__c")
    termLog.pick(term, "Status__c", "Status", "hed__Status__c")
    state.diagnostics.push(...termLog)
    state.loading = false
    state.notify()
    observeFields("Term", termLog)
  } catch (e) {
    if (stale(token)) return
    state.loading = false
    state.error = e instanceof Error ? e.message : String(e)
    state.notify()
    console.error("[UEU] Failed to load term:", e)
  }
}

async function loadAccount(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate

  // Fire case query in parallel with Canvas courses — it's SF-only, no Canvas needed
  loadAccountCasesImpl(recordId, makeAccountCasesDeps(token)).then(casesResult => {
    if (stale(token)) return
    state.accountCases = casesResult
    state.notify()
  })

  const result = await loadAccountCourses(recordId, makeAccountDeps(token))

  if (stale(token)) return

  // Retry exactly once, after 2s, on a missing-Canvas-ID result — SF SPA pages
  // sometimes settle the record data after initial render.
  if (result.error === "no-canvas-id" && !stale(token)) {
    await new Promise(r => setTimeout(r, 2000))
    if (stale(token)) return
    const retry = await loadAccountCourses(recordId, makeAccountDeps(token))
    // Both attempts' diagnostics must reach the dean, whether the retry
    // succeeded or failed.
    if (stale(token)) return
    state.diagnostics.push(...retry.diagnostics)
    if (retry.canvasUserId) {
      state.accountData = {
        canvasUserId: retry.canvasUserId,
        accountName: retry.accountName,
        termGroups: retry.termGroups,
        lastActivityAt: retry.lastActivityAt,
        error: retry.error,
      }
      state.loading = false
      state.notify()
      return
    }
  }

  state.accountData = {
    canvasUserId: result.canvasUserId,
    accountName: result.accountName,
    termGroups: result.termGroups,
    lastActivityAt: result.lastActivityAt,
    error: result.error,
  }
  state.diagnostics.push(...result.diagnostics)
  state.loading = false

  if (result.error === "canvas-session-required") {
    state.studentError = "canvas-session-required"
  }

  state.notify()
}

// ── Navigation dispatch ──────────────────────────────────────────────────────

let navigateTimer: ReturnType<typeof setTimeout> | null = null
function onNavigate(force = false) {
  if (!force && activePath === location.pathname) return
  activePath = location.pathname
  if (navigateTimer) clearTimeout(navigateTimer)
  const token = bumpNavToken()
  clearAllPageState()
  const parsed = parseRecordUrl(activePath)
  state.page = parsed
  state.loading = !!parsed
  state.notify()
  if (parsed) navigateTimer = setTimeout(() => void dispatch(parsed, token), 300)
}

async function dispatch(parsed: NonNullable<ReturnType<typeof parseRecordUrl>>, token: number) {
  const perms = await getPermissions()
  if (stale(token)) return
  if (!perms.sfApi) {
    state.loading = false
    state.error = null
    state.notify()
    return
  }

  if (parsed.objectType === "Case") {
    await loadCaseWrapper(parsed.recordId, token)
  } else if (parsed.objectType === "CourseOffering") {
    await loadCourseOffering(parsed.recordId, token)
  } else if (parsed.objectType === "Term") {
    await loadTerm(parsed.recordId, token)
  } else if (parsed.objectType === "Account") {
    await loadAccount(parsed.recordId, token)
  } else {
    // Unhandled page type — clear loading so UI doesn't get stuck
    state.loading = false
    state.notify()
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Re-run navigation check (call after granting permissions) */
export function refresh() {
  onNavigate(true)
}

/** Start watching for navigation changes */
export function startWatching() {
  // One-shot cleanup: remove the orphaned masquerade-capability cache key left by
  // earlier versions. Safe to call unconditionally — no-op if the key is already gone.
  browser.storage.local.remove("ueu_canvas_capabilities").catch(() => {})

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.ueu_permissions) refresh()
  })
  onNavigate()

  const origPush = history.pushState.bind(history)
  const origReplace = history.replaceState.bind(history)

  history.pushState = function (...args) {
    origPush(...args)
    onNavigate()
  }

  history.replaceState = function (...args) {
    origReplace(...args)
    onNavigate()
  }

  window.addEventListener("popstate", () => onNavigate())

  // SF Lightning sometimes navigates without triggering pushState/popstate.
  // Poll the URL to catch these silent navigations.
  let lastPath = window.location.pathname
  setInterval(() => {
    if (window.location.pathname !== lastPath) {
      lastPath = window.location.pathname
      onNavigate()
    }
  }, 500)
}

/**
 * Load Canvas conversations on demand.
 */
export async function loadConversations(
  studentCanvasId: string,
  instructorCanvasId: string | null,
): Promise<void> {
  const token = currentNavToken()
  if (stale(token) || studentCanvasId !== (state.canvas?.studentId ?? state.accountData?.canvasUserId)) return
  state.loadingConversations = true
  state.conversations = null
  state.conversationError = null
  state.notify()

  const result = await loadCanvasConversations(
    studentCanvasId, instructorCanvasId, makeMessagesDeps(token),
  )

  if (stale(token)) return

  state.conversations = result.conversations
  state.conversationError = result.error
  state.loadingConversations = false
  state.notify()
}
