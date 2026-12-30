/**
 * Background service worker.
 * Telos: Route extension messages and proxy requests across Salesforce domains.
 * Arete: Keep session cookie access in the worker.
 */

import { isRecord, isText } from "../values"
import { isGradingRequest, type Request } from "../grading"
import { verifyOffering } from "./offering"
import { nextCanvasPath } from "../pagination"
import { getPermissions } from "../content/permissions"
import browser from "webextension-polyfill"
import { grading, hasCanvasTab } from "./grading"
import { observe, query } from "./rhizome"

browser.runtime.onInstalled.addListener(() => {
  console.log("[dean-tools] installed")
})

browser.commands.onCommand.addListener((command) => {
  if (command === "reload-extension") {
    console.log("[dean-tools] reloading...")
    browser.runtime.reload()
  }
})

const API_VERSION = "v59.0"

/** Derive the .my.salesforce.com API host from the lightning.force.com host */
function getApiHost(lightningHost: string): string {
  // unityenvironmentaluniversity.lightning.force.com → unityenvironmentaluniversity.my.salesforce.com
  const match = lightningHost.match(/^([^.]+)\.lightning\.force\.com$/)
  if (match) return `${match[1]}.my.salesforce.com`
  // Already a salesforce.com domain
  return lightningHost
}

async function sfApiFetch(sfHost: string, path: string): Promise<unknown> {
  if (!(await getPermissions()).sfApi) throw new Error("Salesforce access revoked")
  const apiHost = getApiHost(sfHost)

  // Try cookie-based auth first (background script can read cookies for the API domain)
  const cookie = await browser.cookies.get({
    url: `https://${apiHost}`,
    name: "sid",
  })

  const headers: Record<string, string> = {}
  if (cookie?.value) {
    headers["Authorization"] = `Bearer ${cookie.value}`
  }

  const res = await fetch(`https://${apiHost}/services/data/${API_VERSION}${path}`, {
    headers,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`SF API ${res.status}: ${path} — ${text.slice(0, 200)}`)
  }

  return res.json()
}

import { CANVAS_HOST, CANVAS_URL, isGradingOrigin } from "../constants"

async function canvasApiFetch(path: string, options: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const cookie = await browser.cookies.get({
    url: `https://${CANVAS_HOST}`,
    name: "_csrf_token",
  })

  const csrfToken = cookie?.value ? decodeURIComponent(cookie.value) : undefined
  const method = options.method ?? "GET"

  const res = await fetch(`https://${CANVAS_HOST}${path}`, {
    method,
    headers: {
      "Accept": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Canvas API ${res.status}: ${path} — ${text.slice(0, 200)}`)
  }

  const data = await res.json()
  if (method !== "GET") return data
  return { data, next: nextCanvasPath(res.headers.get("Link"), CANVAS_URL, path) }
}

type Incoming = { type: "grading-access"; input: Request }
  | { type: "grading-tab" | "canvas-session-check" }
  | { type: "sf-api"; sfHost: string; path: string }
  | { type: "canvas-api"; path: string }
  | { type: "canvas-message"; recipientId: string; subject: string; body: string }
  | { type: "rhizome-query"; subject: string }
  | { type: "rhizome-observe" } & Parameters<typeof observe>[0]

function isIncoming(value: unknown): value is Incoming {
  if (!isRecord(value)) return false
  switch (value.type) {
    case "grading-access": return isGradingRequest(value.input)
    case "grading-tab":
    case "canvas-session-check": return true
    case "sf-api": return isText(value.sfHost) && isText(value.path) && value.path.startsWith("/")
    case "canvas-api": return isText(value.path) && value.path.startsWith("/api/v1/")
    case "canvas-message": return isText(value.recipientId) && isText(value.subject) && isText(value.body)
    case "rhizome-query": return isText(value.subject)
    case "rhizome-observe":
      return isText(value.subject) && isText(value.predicate) && isText(value.object) &&
        (value.note === undefined || typeof value.note === "string") &&
        (value.confidence === undefined || typeof value.confidence === "number") &&
        (value.phase === undefined || value.phase === "volatile" || value.phase === "fluid" || value.phase === "salt")
    default: return false
  }
}

browser.runtime.onMessage.addListener((message: unknown, sender: browser.Runtime.MessageSender) => {
  if (!isIncoming(message)) return
  if (message.type === "grading-tab") return hasCanvasTab()
  if (message.type === "grading-access") {
    const url = new URL(sender.tab?.url || "about:blank")
    const settings = url.origin === CANVAS_URL &&
      Number(url.pathname.match(/^\/courses\/(\d+)\/(?:settings|details)\/?$/)?.[1]) === message.input?.course
    const offering = isGradingOrigin(url.origin) && message.input.origin === url.origin &&
      /^\/lightning\/r\/(CourseOffering|hed__Course_Offering__c)\/[a-zA-Z0-9]+\/view\/?$/.test(url.pathname)
    if (!settings && !offering) return Promise.resolve({ error: "Reopen the course and try again." })
    const tabId = sender.tab?.id
    if (tabId == null || sender.frameId !== 0) return Promise.resolve({ error: "Reopen this course." })
    const current = async () => (await browser.tabs.get(tabId)).url
    const guard = async () => {
      if (offering) await verifyOffering(message.input, current, sfApiFetch)
      else if (message.input.offeringId || await current() !== url.href) throw new Error("Course page changed.")
    }
    return grading(message.input, guard).catch((e: unknown) => ({
      error: e instanceof Error ? e.message : "Canvas unavailable.",
    }))
  }
  if (message.type === "sf-api") {
    const { sfHost, path } = message
    if (!sender.tab?.url || new URL(sender.tab.url).host !== sfHost ||
        !/\.(salesforce|force)\.com$/.test(sfHost)) return Promise.resolve({ error: "Check Salesforce origin" })
    return sfApiFetch(sfHost, path)
  }

  if (message.type === "canvas-api") {
    const { path } = message
    return getPermissions().then(permissions => {
      if (!permissions.sfApi) throw new Error("Salesforce access revoked")
      return canvasApiFetch(path)
    })
  }

  if (message.type === "canvas-message") {
    const { recipientId, subject, body } = message
    return canvasApiFetch("/api/v1/conversations", {
      method: "POST",
      body: { recipients: [recipientId], subject, body, group_conversation: false },
    })
  }

  if (message.type === "canvas-session-check") {
    return browser.cookies.get({ url: `https://${CANVAS_HOST}`, name: "_canvas_session" })
      .then(cookie => ({ hasSession: !!cookie?.value }))
  }

  if (message.type === "rhizome-observe") {
    const { subject, predicate, object, confidence, phase, note } = message
    return observe({ subject, predicate, object, confidence, phase, note })
      .then(() => ({ ok: true }))
      .catch((e: unknown) => ({ ok: false, error: String(e) }))
  }

  if (message.type === "rhizome-query") {
    const { subject } = message
    return query(subject)
      .then(edges => ({ ok: true, edges }))
      .catch((e: unknown) => ({ ok: false, error: String(e), edges: [] }))
  }

  return Promise.resolve({ ok: true })
})
