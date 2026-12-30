import browser from "webextension-polyfill"
import { grading, hasCanvasTab } from "../background/grading"
import { CANVAS_URL, LOCAL_PREVIEW } from "../constants"
import { isRecord } from "../values"
import { isGradingRequest } from "../grading"

// No Salesforce proxy, native messaging, or arbitrary Canvas API messages in the preview.
browser.runtime.onMessage.addListener((message: unknown, sender: browser.Runtime.MessageSender) => {
  if (!LOCAL_PREVIEW || !sender.tab?.url || sender.frameId !== 0) return
  const { id: tabId, url: original } = sender.tab
  if (tabId == null) return
  const url = new URL(original)
  const course = Number(url.pathname.match(/^\/courses\/(\d+)\/(?:settings|details)\/?$/)?.[1])
  if (url.origin !== CANVAS_URL || !course) return
  if (!isRecord(message)) return
  const { type, input } = message
  if (type === "grading-tab") return hasCanvasTab()
  if (type === "grading-access" && isGradingRequest(input) && input.course === course && !input.origin) {
    const verifyPage = async () => {
      if ((await browser.tabs.get(tabId)).url !== original) throw new Error("Course page changed.")
    }
    return grading(input, verifyPage).catch((e: unknown) => ({
      error: e instanceof Error ? e.message : "Local Canvas unavailable.",
    }))
  }
})
