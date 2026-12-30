/**
 * DevTools — diagnostic panel for the dean extension overlay.
 *
 * Shows field names, diagnostic counts,
 * and support message sending.
 */

import { Show } from "solid-js"
import { saveSettings } from "../content/permissions"
import { diagnostic } from "./diagnostic"
import { useStore } from "./useStore"
import type { DiagEntry } from "../content/sf/resolve"

export function DevTools(props: {
  diagnostics: () => DiagEntry[]
  copied: () => boolean
  sendStatus: () => "idle" | "sending" | "sent" | "error"
  supportId: () => string
  setSupportId: (v: string) => void
  hasConsent: () => boolean
  onCopyState: () => void
  onSendDiagnostic: () => void
  onRevoke: () => void
}) {
  const get = useStore()
  const caseRaw = get("caseRaw")
  const coRaw = get("coRaw")
  const copRaw = get("copRaw")
  const contactRaw = get("contactRaw")

  return (
    <details class="ueu-dev">
      <summary>Dev <span style={{"font-size": "0.6rem", "color": "#999"}}>({__BUILD_HASH__})</span></summary>
      <button onClick={props.onCopyState} class={props.copied() ? "ueu-btn-copied" : ""}>
        {props.copied() ? "Copied!" : "Copy diagnostic"}
      </button>
      <small>Copies only build, status and event counts.</small>
      <Show when={caseRaw()}>
        {raw => (
          <details class="ueu-dev-raw">
            <summary>Case fields ({Object.keys(raw()).length})</summary>
            <pre class="ueu-dev-raw-pre">{Object.keys(raw()).sort().join("\n")}</pre>
          </details>
        )}
      </Show>
      <Show when={coRaw()}>
        {raw => (
          <details class="ueu-dev-raw">
            <summary>CO fields ({Object.keys(raw()).length})</summary>
            <pre class="ueu-dev-raw-pre">{Object.keys(raw()).sort().join("\n")}</pre>
          </details>
        )}
      </Show>
      <Show when={copRaw()}>
        {raw => (
          <details class="ueu-dev-raw">
            <summary>COP fields ({Object.keys(raw()).length})</summary>
            <pre class="ueu-dev-raw-pre">{Object.keys(raw()).sort().join("\n")}</pre>
          </details>
        )}
      </Show>
      <Show when={contactRaw()}>
        {raw => (
          <details class="ueu-dev-raw">
            <summary>Contact/Account fields ({Object.keys(raw()).length})</summary>
            <pre class="ueu-dev-raw-pre">{Object.keys(raw()).sort().join("\n")}</pre>
          </details>
        )}
      </Show>
      <pre class="ueu-dev-raw-pre">{diagnostic(props.diagnostics(), get("offeringData")()?.students.length ?? 0, !!get("error")())}</pre>

      <div class="ueu-dev-support">
        <label class="ueu-dev-label">Support Canvas ID</label>
        <input
          class="ueu-dev-input"
          type="text"
          placeholder="Canvas user ID"
          value={props.supportId()}
          onInput={e => props.setSupportId(e.currentTarget.value)}
          onBlur={() => saveSettings({ supportCanvasId: props.supportId().trim() })}
        />
        <button
          onClick={props.onSendDiagnostic}
          disabled={!props.supportId().trim() || props.sendStatus() === "sending"}
          class={props.sendStatus() === "sent" ? "ueu-btn-copied" : props.sendStatus() === "error" ? "ueu-btn-revoke" : ""}
        >
          {props.sendStatus() === "sending" ? "Sending…" : props.sendStatus() === "sent" ? "Sent!" : props.sendStatus() === "error" ? "Failed" : "Send diagnostic"}
        </button>
      </div>

      <Show when={props.hasConsent()}>
        <button onClick={props.onRevoke} class="ueu-btn-revoke">
          Revoke Salesforce access
        </button>
      </Show>
    </details>
  )
}
