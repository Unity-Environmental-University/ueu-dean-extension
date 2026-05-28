/**
 * Content-script side of the page bridge.
 *
 * Telos: let the extension read fields from the host page's JS context
 *   (Salesforce LWC state) without coupling content-script code to the
 *   page's own globals.
 * Arete: transport failures are *distinguishable* from genuine empties.
 *   Right now they are NOT — request() returns []/{}/null on a 3s
 *   timeout with no signal to the caller, which is algedonic suppression
 *   dressed as resilience. The honest virtue would be: a timeout returns
 *   a discriminable value (e.g. {kind:"timeout"}) so callers can decide
 *   whether to retry, warn the user, or proceed. Until that's wired,
 *   this file is in known violation of its own arete — flagged for a
 *   future zergling, not a drone.
 *
 * Injects page-bridge.ts into the page context and provides
 * a promise-based API for the rest of the extension to use.
 */

import browser from "webextension-polyfill"

const CHANNEL = "ueu-dean-tools"

let bridgeReady = false
const pending = new Map<string, (data: any) => void>()

// Listen for responses from the page bridge
window.addEventListener("message", (event) => {
  if (event.source !== window) return
  const msg = event.data
  if (msg?.channel !== CHANNEL) return

  if (msg.type === "ready") {
    bridgeReady = true
    return
  }

  const resolve = pending.get(msg.type)
  if (resolve) {
    pending.delete(msg.type)
    resolve(msg.data)
  }
})

async function request<T>(action: string, extra?: Record<string, any>): Promise<T> {
  await ensureBridge()
  return new Promise((resolve) => {
    // Map action to response type
    const responseType =
      action === "capture-labels" ? "labels" :
      action === "read-all-fields" ? "all-fields" :
      action === "read-field" ? "field" : action

    pending.set(responseType, resolve)
    window.postMessage({ channel: CHANNEL, action, ...extra }, "*")

    // Timeout after 3s
    setTimeout(() => {
      if (pending.has(responseType)) {
        pending.delete(responseType)
        resolve((action === "capture-labels" ? [] : action === "read-all-fields" ? {} : null) as T)
      }
    }, 3000)
  })
}
//Can we move this with other exports, expectially because it's declared AFTER and can we just export x as y do avoid function overhead?
export function injectBridge() {
  inject()
}
function inject(): Promise<void> {
  return new Promise((resolve) => {
    // If already ready, resolve immediately
    if (bridgeReady) { resolve(); return }

    const script = document.createElement("script")
    script.src = browser.runtime.getURL("src/content/page-bridge.js")
    document.head.appendChild(script)
    script.onload = () => {
      script.remove()
      // Wait for the ready message
      const check = setInterval(() => {
        if (bridgeReady) { clearInterval(check); resolve() }
      }, 50)
      // Give up after 2s
      setTimeout(() => { clearInterval(check); resolve() }, 2000)
    }
  })
}

/** Ensure bridge is injected and ready before making a request */
async function ensureBridge() {
  if (!bridgeReady) await inject()
}

export function captureLabels(): Promise<string[]> {
  return request<string[]>("capture-labels")
}

export function readAllFields(): Promise<Record<string, string>> {
  return request<Record<string, string>>("read-all-fields")
}

export function readField(label: string): Promise<string | null> {
  return request<string | null>("read-field", { label })
}
