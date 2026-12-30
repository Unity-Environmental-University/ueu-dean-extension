import browser from "webextension-polyfill"
import { CANVAS_URL } from "../constants"
import { isRecord } from "../values"
import { tabHint, type Review } from "../grading"
import { nextCanvasPath } from "../pagination"

export interface GradingClient {
  read(path: string): Promise<unknown>
  /** Reject incomplete or malformed rosters. No partial list can authorize a write. */
  list<T>(path: string, accepts: (row: unknown) => row is T): Promise<T[]>
  /** Recheck the initiating tab and course association before each change. */
  write(path: string, method: "POST" | "PUT", body: object): Promise<unknown>
}

export async function hasCanvasTab() {
  const origin = new URL(CANVAS_URL)
  const tabs = await browser.tabs.query({ url: origin.protocol + "//" + origin.hostname + "/*" })
  return tabs.some(tab => tab.url && new URL(tab.url).origin === origin.origin && !tab.discarded)
}

async function request(path: string, method = "GET", body?: object, headers: Record<string, string> = {}) {
  const response = await fetch(CANVAS_URL + "/api/v1" + path, {
    method,
    headers: { Accept: "application/json", ...headers },
    body: JSON.stringify(body),
    credentials: "include",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 401) throw new Error("Sign in to Canvas.")
  if (response.status === 403) throw new Error("Canvas denied permission.")
  if (!response.ok) throw new Error("Canvas could not complete the request.")
  const data: unknown = await response.json()
  const next = nextCanvasPath(response.headers.get("Link"), CANVAS_URL, "/api/v1" + path)
  return { data, next }
}

export function gradingClient(verifySource: () => Promise<void>, actor?: Review["actor"]): GradingClient {
  return {
    async read(path) {
      return (await request(path)).data
    },
    async list<T>(path: string, accepts: (row: unknown) => row is T) {
      const rows: T[] = []
      let cursor = path + "&per_page=100&page=1"
      for (let page = 1; page <= 50; page++) {
        const { data, next } = await request(cursor)
        if (!Array.isArray(data) || !data.every(accepts)) throw new Error("Could not verify the Canvas roster.")
        rows.push(...data)
        if (!next) return rows
        cursor = next.slice("/api/v1".length)
      }
      throw new Error("Too many records to safely verify.")
    },
    async write(path, method, body) {
      const cookie = await browser.cookies.get({ url: CANVAS_URL, name: "_csrf_token" })
      if (!cookie?.value) throw new Error("Sign in to Canvas again.")
      if (!await hasCanvasTab()) throw new Error(tabHint)
      await verifySource()
      const { data: user } = await request("/users/self")
      if (!actor || !isRecord(user) || user.id !== actor) throw new Error("Canvas user changed. Review again.")
      const headers = { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(cookie.value) }
      return (await request(path, method, body, headers)).data
    },
  }
}
