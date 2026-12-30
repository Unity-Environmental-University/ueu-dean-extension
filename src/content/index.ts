/**
 * Content script — injected into Salesforce pages.
 *
 * Telos: be the single entrypoint the manifest loads on every SF page;
 *   bring up the navigation watcher (core.ts) and mount the overlay UI
 *   once the DOM is ready. Everything else flows from here.
 * Arete: tryMount is idempotent — multiple readiness signals can fire
 *   it without producing duplicate UI. The retry-with-backoff exists
 *   because SF may have already routed before our pushState intercept
 *   was installed; if that race ever stops mattering, the retry loop
 *   should go away rather than survive as dead code.
 *
 * Watches URL for record page navigation, fetches data via SF API,
 * and mounts the overlay UI.
 */

import { startWatching } from "./core"
import { mountOverlay } from "./overlay"

import { CANVAS_URL } from "../constants"
import { watchCourseSettings } from "./course-settings"

let mounted = false

function tryMount() {
  if (mounted) return
  const root = document.body
  if (!root) return

  startWatching()
  mountOverlay(root)
  mounted = true

  // SF may have already routed before our pushState intercept was installed.
  // Retry with backoff until data loads or we give up.
  const delays = [500, 1000, 2000, 4000]
  let attempt = 0
  function retryIfNeeded() {
    if (attempt >= delays.length) return
    setTimeout(async () => {
      const m = await import("./core")
      if (!m.state.caseData && !m.state.canvas && !m.state.loading) {
        m.refresh()
      }
      attempt++
      retryIfNeeded()
    }, delays[attempt])
  }
  retryIfNeeded()
}

if (location.origin === CANVAS_URL) {
  watchCourseSettings()
} else {
  tryMount()

  // Salesforce is a SPA — re-check if we haven't mounted yet
  const observer = new MutationObserver(() => {
    if (!mounted) tryMount()
  })

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  })
}
