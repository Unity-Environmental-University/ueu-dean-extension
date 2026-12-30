/**
 * Overlay — the root component injected into Salesforce/Canvas pages.
 *
 * Composes: CaseView, AccountView, CourseOfferingView, DevTools, FeedbackFooter.
 * Everything renders inside the Shadow DOM so our styles apply.
 */

import { createSignal, createMemo, createEffect, createResource, onCleanup, Show } from "solid-js"
import browser from "webextension-polyfill"
import { CaseView } from "./CaseView"
import { createHistoryState, HistoryPanel } from "./HistoryDrawer"
import { AccountView } from "./AccountView"
import { CourseOfferingView } from "./CourseOfferingView"
import { DevTools } from "./DevTools"
import { FeedbackFooter } from "./FeedbackFooter"
import { diagnostic } from "./diagnostic"
import { getPermissions, setPermissions, revokeAll, getSettings } from "../content/permissions"
import { refresh, state } from "../content/core"
import { useStore } from "./useStore"

const UPDATE_CHECK_URL = "https://raw.githubusercontent.com/Unity-Environmental-University/ueu-dean-extension/main/manifest.json"

export function Overlay() {
  const [open, setOpen] = createSignal(false)
  const [copied, setCopied] = createSignal(false)
  const [sendStatus, setSendStatus] = createSignal<"idle" | "sending" | "sent" | "error">("idle")
  const [drawerOpen, setDrawerOpen] = createSignal(false)
  const [updateAvailable, setUpdateAvailable] = createSignal<string | null>(null)
  const historyState = createHistoryState()

  const [perms, { refetch: refetchPerms }] = createResource(getPermissions)
  const permissionsChanged = (changes: Record<string, unknown>, area: string) => {
    if (area === "local" && changes.ueu_permissions) void refetchPerms()
  }
  browser.storage.onChanged.addListener(permissionsChanged)
  onCleanup(() => browser.storage.onChanged.removeListener(permissionsChanged))
  const [supportId, setSupportId] = createSignal("")
  getSettings().then(s => setSupportId(s.supportCanvasId))

  // Check for updates once on load
  const installedVersion = browser.runtime.getManifest().version
  fetch(UPDATE_CHECK_URL, { cache: "no-store" })
    .then(r => r.json())
    .then(m => { if (m.version && m.version !== installedVersion) setUpdateAvailable(m.version) })
    .catch(() => { /* silent — update check is best-effort */ })

  const get = useStore()
  const diagnostics = get("diagnostics")
  const page = createMemo(get("page"))

  // Reset history filters + close drawer when navigating to a new page
  createEffect(() => {
    page()  // track page changes
    historyState.setSubTypeFilter("")
    historyState.setStatusFilter("")
    setDrawerOpen(false)
    historyState.setDrawerOpen(false)
  })

  const hasConsent = () => perms()?.sfApi ?? false

  async function grantSfApi() {
    await setPermissions({ sfApi: true })
    await refetchPerms()
    refresh()
  }

  async function revokeSfApi() {
    await revokeAll()
    refresh()
    await refetchPerms()
  }

  function buildDiagnosticText() {
    return diagnostic(state.diagnostics, state.offeringData?.students.length ?? 0,
      !!(state.error || state.studentError || state.courseOfferingError || state.accountData?.error))
  }

  async function handleCopyState() {
    await navigator.clipboard.writeText(buildDiagnosticText())
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  async function handleSendDiagnostic() {
    const recipientId = supportId().trim()
    if (!recipientId) return
    setSendStatus("sending")
    try {
      await browser.runtime.sendMessage({ type: "canvas-message", recipientId, subject: `Dean Tools diagnostic`, body: buildDiagnosticText() })
      setSendStatus("sent")
      setTimeout(() => setSendStatus("idle"), 3000)
    } catch {
      setSendStatus("error")
      setTimeout(() => setSendStatus("idle"), 3000)
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(o => !o)}
        class="ueu-fab"
        title="UEU Dean Tools"
      >
        U
      </button>

      <Show when={open()}>
        <div class="ueu-backdrop" onClick={() => setOpen(false)}>
          <div class="ueu-dialog-wrap" onClick={e => e.stopPropagation()}>
            <div class="ueu-dialog-main" classList={{"ueu-dialog-drawer-open": drawerOpen()}}>
            <header>
              <h2>Dean Tools</h2>
            </header>

            <Show when={updateAvailable()}>
              <div class="ueu-update-banner">
                v{updateAvailable()} available (you have v{installedVersion}).{" "}
                <a href="https://unity-environmental-university.github.io/ueu-dean-extension/update.html" target="_blank" rel="noopener noreferrer">How to update</a>
              </div>
            </Show>

            <Show when={hasConsent()} fallback={
              <section class="ueu-consent">
                <h3>Permissions Required</h3>
                <p>
                  This extension reads your Salesforce case records using your
                  active session to show case details and link to Canvas courses.
                </p>
                <ul>
                  <li>Reads case and course offering records via the Salesforce API</li>
                  <li>Uses your existing Salesforce session cookie for authentication</li>
                  <li>Uses Salesforce and Canvas to look up records</li>
                  <li>Support reports include build and event counts only</li>
                </ul>
                <button class="ueu-btn-consent" onClick={grantSfApi}>
                  I understand — enable Salesforce access
                </button>
              </section>
            }>
              <section>
                <Show when={page()?.objectType === "Account"} fallback={
                  <Show when={page()?.objectType === "CourseOffering"} fallback={
                    <CaseView historyState={historyState} onDrawerToggle={setDrawerOpen} />
                  }>
                    <CourseOfferingView />
                  </Show>
                }>
                  <AccountView />
                </Show>
              </section>
            </Show>

            <DevTools
              diagnostics={diagnostics}
              copied={copied}
              sendStatus={sendStatus}
              supportId={supportId}
              setSupportId={setSupportId}
              hasConsent={hasConsent}
              onCopyState={handleCopyState}
              onSendDiagnostic={handleSendDiagnostic}
              onRevoke={revokeSfApi}
            />

            <FeedbackFooter
              onClose={() => setOpen(false)}
              buildDiagnosticText={buildDiagnosticText}
            />
            </div>{/* end ueu-dialog-main */}
            <Show when={drawerOpen()}>
              <HistoryPanel
                get={get}
                state={historyState}
                onClose={() => { historyState.setDrawerOpen(false); setDrawerOpen(false) }}
              />
            </Show>
          </div>{/* end ueu-dialog-wrap */}
        </div>
      </Show>
    </>
  )
}
