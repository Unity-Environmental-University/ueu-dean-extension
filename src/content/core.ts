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
import { pick, createDiagLog, type DiagLog } from "./sf/resolve"
import { observeFields, observeCaseComplete } from "./observer"
import { loadAccountCourses } from "./loaders/account"
import { loadCase as loadCaseImpl } from "./case/load"
import { loadCourseOffering as loadCourseOfferingImpl } from "./loaders/course-offering"
import { loadAccountCases as loadAccountCasesImpl } from "./loaders/account-cases"
import { loadCanvasConversations } from "./loaders/canvas-messages"
import { CANVAS_HOST } from "../constants"
import {
  state, clearAllPageState,
  stale, bumpNavToken, currentNavToken, applyPatch,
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

async function canvasFetch<T>(path: string): Promise<T> {
  let result: any
  try {
    result = await browser.runtime.sendMessage({
      type: "canvas-api",
      path,
    })
  } catch (e) { wrapContextError(e) }
  if (result?.error) throw new Error(result.error)
  return result as T
}

// ── Dep factories ────────────────────────────────────────────────────────────

function makeCaseDeps(token: number) {
  return {
    getRecord,
    sfQuery,
    describeObject,
    canvasFetch,
    isStale: () => stale(token),
    onUpdate: (patch: Parameters<typeof applyPatch>[0]) => {
      if (stale(token)) return        // drop writes from superseded navigations
      applyPatch(patch)
    },
    observeFields,
    observeCaseComplete,
  }
}

// ── Loader wrappers ──────────────────────────────────────────────────────────

async function loadCaseWrapper(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate
  await loadCaseImpl(recordId, makeCaseDeps(token))
}

async function loadCourseOffering(recordId: string, token: number) {
  // State already cleared by clearAllPageState() in doNavigate
  const result = await loadCourseOfferingImpl(recordId, {
    getRecord,
    sfQuery,
    canvasFetch,
    isStale: () => stale(token),
  })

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

  if (result.error && result.error !== "canvas-session-required") {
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
  loadAccountCasesImpl(recordId, { sfQuery, isStale: () => stale(token) }).then(casesResult => {
    if (stale(token)) return
    state.accountCases = casesResult
    state.notify()
  })

  const result = await loadAccountCourses(recordId, {
    getRecord,
    canvasFetch,
    isStale: () => stale(token),
  })

  if (stale(token)) return

  // If Canvas ID missing on first try, retry once after 2s — SF SPA pages sometimes
  // settle the record data after initial render
  if (result.error === "no-canvas-id" && !stale(token)) {
    await new Promise(r => setTimeout(r, 2000))
    if (stale(token)) return
    const retry = await loadAccountCourses(recordId, {
      getRecord,
      canvasFetch,
      isStale: () => stale(token),
    })
    // Always surface the retry's diagnostics (whether it succeeded or failed) so the
    // dean can see what the second attempt found. Previously only the successful path
    // pushed retry.diagnostics; a second-failure silently discarded them.
    if (!stale(token)) state.diagnostics.push(...retry.diagnostics)
    if (!stale(token) && retry.canvasUserId) {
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
let navigating = false

function onNavigate() {
  if (navigateTimer) clearTimeout(navigateTimer)
  navigateTimer = setTimeout(doNavigate, 300)
}

async function doNavigate() {
  // If a previous doNavigate is still running, mark for re-run after it bails
  if (navigating) {
    onNavigate()
    return
  }
  navigating = true
  try {
    await doNavigateInner()
  } finally {
    navigating = false
  }
}

async function doNavigateInner() {
  const parsed = parseRecordUrl(window.location.pathname)

  if (!parsed) {
    if (state.page) {
      state.page = null
      clearAllPageState()
      state.notify()
    }
    return
  }

  // Skip-reload guard: same record, already loaded, don't redo the work.
  // Checks BOTH recordId and objectType — SF record IDs are unique per org so
  // objectType can't actually disagree for a matching recordId today, but the
  // guard's whole job is "is this genuinely the same page," and checking only
  // half of "same page" is a landmine for the next person who loosens that
  // uniqueness assumption (e.g. widening parseRecordUrl's regex).
  if (
    state.page?.recordId === parsed.recordId &&
    state.page?.objectType === parsed.objectType &&
    (state.caseData || state.canvas || state.accountData || state.offeringData)
  ) return

  // Clear old state, set new page + loading, then notify once.
  // Single notify means the UI goes straight from old content → "Loading..."
  // for the new page type, with no empty-state flash in between.
  clearAllPageState()
  state.page = parsed
  state.loading = true
  state.notify()
  const token = bumpNavToken()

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
  state.page = null
  onNavigate()
}

/** Start watching for navigation changes */
export function startWatching() {
  // One-shot cleanup: remove the orphaned masquerade-capability cache key left by
  // earlier versions. Safe to call unconditionally — no-op if the key is already gone.
  browser.storage.local.remove("ueu_canvas_capabilities").catch(() => {})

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
  state.loadingConversations = true
  state.conversations = null
  state.conversationError = null
  state.notify()

  const result = await loadCanvasConversations(studentCanvasId, instructorCanvasId, {
    canvasFetch,
    isStale: () => stale(token),
  })

  if (stale(token)) return

  state.conversations = result.conversations
  state.conversationError = result.error
  state.loadingConversations = false
  state.notify()
}
