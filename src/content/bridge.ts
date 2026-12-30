/**
 * Page bridge for Salesforce fields.
 * Telos: Read field values across the isolated script boundary.
 * Arete: Match replies by type. Callers must serialize requests of the same type.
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

const responses = {
  "capture-labels": { type: "labels", empty: () => [] },
  "read-all-fields": { type: "all-fields", empty: () => ({}) },
  "read-field": { type: "field", empty: () => null },
}

async function request<T>(action: keyof typeof responses, extra?: Record<string, string>): Promise<T> {
  await ensureBridge()
  return new Promise((resolve) => {
    const { type: responseType, empty } = responses[action]
    pending.set(responseType, resolve)
    window.postMessage({ channel: CHANNEL, action, ...extra }, "*")

    // Timeout after 3s
    setTimeout(() => {
      if (pending.has(responseType)) {
        pending.delete(responseType)
        resolve(empty() as T)
      }
    }, 3000)
  })
}

function inject(): Promise<void> {
  return new Promise((resolve) => {
    // If already ready, resolve immediately
    if (bridgeReady) { resolve(); return }

    const script = document.createElement("script")
    script.src = browser.runtime.getURL("src/page/page-bridge.js")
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

export { inject as injectBridge }

export function captureLabels(): Promise<string[]> {
  return request<string[]>("capture-labels")
}

export function readAllFields(): Promise<Record<string, string>> {
  return request<Record<string, string>>("read-all-fields")
}

export function readField(label: string): Promise<string | null> {
  return request<string | null>("read-field", { label })
}
