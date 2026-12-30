/**
 * Content script — injected into Salesforce pages.
 *
 * Telos: be the single entrypoint the manifest loads on every SF page;
 *   bring up the navigation watcher (core.ts) and mount the overlay UI
 *   once the DOM is ready. Everything else flows from here.
 * Arete: tryMount is idempotent — multiple readiness signals can fire
 *   it without producing duplicate UI. The route watcher owns subsequent reloads.
 *
 * Watches URL for record page navigation, fetches data via Salesforce API,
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

  // startWatching reads the current route and watches subsequent Lightning navigation.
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
