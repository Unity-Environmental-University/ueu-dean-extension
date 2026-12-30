/**
 * Content script entry point.
 * Telos: Start the course settings action on Canvas or the record overlay on Salesforce.
 * Arete: Mount the Salesforce overlay once, even when the document body appears late.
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
