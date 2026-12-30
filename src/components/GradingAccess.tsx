import { createSignal, For, onMount, onCleanup, Show } from "solid-js"
import browser from "webextension-polyfill"
import { isRecord, isText } from "../values"
import { tabHint, isReview, type Review, type Request } from "../grading"

export function GradingAccess(props: { course: number; offeringId?: string }) {
  const [open, setOpen] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [review, setReview] = createSignal<Review>()
  const [choice, setChoice] = createSignal("")
  const [deadline, setDeadline] = createSignal("")
  const [error, setError] = createSignal("")
  const [receipt, setReceipt] = createSignal("")
  const teacher = () => review()?.teachers.find((t) => String(t.enrollment) === choice())
  const course = props.course
  const page = location.pathname
  const offeringId = props.offeringId
  let dialog!: HTMLDialogElement
  async function tabs() {
    try {
      setOpen((await browser.runtime.sendMessage({ type: "grading-tab" })) === true)
    } catch {
      setOpen(false)
    }
  }
  onMount(() => {
    void tabs()
    const timer = setInterval(tabs, 2500)
    onCleanup(() => clearInterval(timer))
  })
  async function run(save: boolean) {
    if (busy() || !open()) return
    if (!save) {
      setReview(undefined)
      setChoice("")
      setDeadline("")
      setError("")
      setReceipt("")
      dialog.showModal()
    }
    setBusy(true)
    try {
      if (location.pathname !== page || course !== props.course || offeringId !== props.offeringId)
        throw new Error("Page changed. Reopen this course.")
      const source = { course, ...(offeringId ? { offeringId, origin: location.origin } : {}) }
      let input: Request = source
      if (save) {
        const previous = review()
        const selected = teacher()
        if (!previous || !selected) throw new Error("Review the instructor again.")
        input = { ...source, review: previous, enrollment: selected.enrollment, deadline: deadline() }
      }
      const response: unknown = await browser.runtime.sendMessage({ type: "grading-access", input })
      if (isRecord(response) && isText(response.error)) throw new Error(response.error)
      if (save && isRecord(response) && isText(response.receipt)) setReceipt(response.receipt)
      else if (!save && isReview(response) && response.course === course) setReview(response)
      else throw new Error("Unable to verify Canvas access.")
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : "Canvas unavailable.") +
          (save ? " Check the section in Canvas before retrying." : ""),
      )
    } finally {
      setBusy(false)
    }
  }
  function hint() {
    if (!open()) return tabHint
    return course ? "" : "Missing Canvas course ID"
  }
  return (
    <div class="dean-access">
      <style>{`
      .dean-access {font:14px/1.45 system-ui,sans-serif; margin:8px 0; color:#213731}
      .dean-access button {font:inherit;font-weight:600;border:1px solid #176350;color:white;background:#176350;border-radius:5px;padding:8px 12px;cursor:pointer}
      .dean-access button:hover:not(:disabled){background:#104838}
      .dean-access button:disabled {background:#edf1ef;color:#596560;border-color:#ccd6d2;cursor:not-allowed}
      .dean-access span[title] {display:inline-block;max-width:100%}
      .dean-access span[title] button:disabled {pointer-events:none}
      .dean-access dialog {font:inherit;box-sizing:border-box;color:inherit;background:white;border:none;border-radius:12px;width:min(440px,94vw);padding:24px;max-height:90vh;overflow:auto;box-shadow:0 16px 48px #102f2940}
      .dean-access dialog::backdrop {background:#0b242961}
      .dean-access h2 {font:600 20px/1.25 system-ui;margin:0 0 12px}
      .dean-access label {display:block;font-weight:600;margin:14px 0 4px}
      .dean-access select,.dean-access input {font:inherit;color:inherit;box-sizing:border-box;background:white;width:100%;height:auto;border:1px solid #81918b;padding:8px;border-radius:5px;margin:5px 0}
      .dean-access p {font:inherit;margin:10px 0;overflow-wrap:anywhere}
      .dean-access footer {display:flex;justify-content:flex-end;gap:8px;margin-top:18px}
      .dean-access button.secondary:not(:hover){background:white;color:#176350}
      .dean-access [role=alert]{color:#9a3525}
    `}</style>
      <span title={hint()} tabindex={hint() ? 0 : undefined} aria-label={hint() || undefined}>
        <button type="button" disabled={!!hint()} onClick={() => run(false)}>
          Extend grading access
        </button>
      </span>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (busy()) e.preventDefault()
        }}
      >
        <h2>Extend grading access</h2>
        <Show when={!receipt() && !error() && review()}>
          {(summary) => (
            <>
              <p>
                <strong>{summary().name}</strong> · #{course}
              </p>
              <Show
                when={summary().teachers.length}
                fallback={
                  <p>
                    No eligible existing teacher with verified expired access. Review term dates,
                    role, section restrictions and existing extensions in Canvas.
                  </p>
                }
              >
                <label>
                  Instructor and current section
                  <select
                    disabled={busy()}
                    value={choice()}
                    onChange={(e) => {
                      setChoice(e.currentTarget.value)
                      setDeadline("")
                    }}
                  >
                    <option value="">Choose an instructor</option>
                    <For each={summary().teachers}>
                      {(candidate) => (
                        <option value={candidate.enrollment}>
                          {candidate.name} (#{candidate.id}) · {candidate.source}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <Show when={teacher()}>
                  {(selected) => (
                    <>
                      <p>
                        {selected().section ? "Reuse" : "Create"} instructor-only section
                        <br />
                        <strong>{selected().target}</strong> {selected().section ? "#" + selected().section : ""}
                      </p>
                      <Show when={selected().until}>
                        {until => (
                          <p>
                            Current deadline{" "}
                            {new Date(until()).toLocaleString("en-US", { timeZone: summary().zone })}
                          </p>
                        )}
                      </Show>
                      <label>
                        Extend through
                        <input
                          type="date"
                          disabled={busy()}
                          min={summary().today}
                          value={deadline()}
                          onInput={(e) => setDeadline(e.currentTarget.value)}
                        />
                      </label>
                      <p>
                        From {summary().start} at midnight through {deadline() || "the selected date"} at 11:59
                        PM ({summary().zone}).
                      </p>
                      <p>
                        Restores the existing Teacher role across this course. Student enrollments and
                        course dates stay unchanged.
                      </p>
                    </>
                  )}
                </Show>
              </Show>
            </>
          )}
        </Show>
        <Show when={busy()}>
          <p role="status">Checking Canvas…</p>
        </Show>
        <Show when={error() || (!open() && !receipt())}>
          <p role="alert">{error() || tabHint}</p>
        </Show>
        <Show when={receipt()}>
          <p role="status" style={{ "white-space": "pre-line", "user-select": "text" }}>
            {receipt()}
          </p>
          <p>Copy this receipt to the extended-access tracker.</p>
        </Show>
        <footer>
          <button type="button" class="secondary" disabled={busy()} onClick={() => dialog.close()}>
            {receipt() || error() ? "Close" : "Cancel"}
          </button>
          <Show when={teacher() && !error() && !receipt()}>
            <button
              type="button"
              disabled={busy() || !open() || !deadline() || deadline() < review()!.today}
              onClick={(e) => {
                if (e.isTrusted) void run(true)
              }}
            >
              Extend access
            </button>
          </Show>
        </footer>
      </dialog>
    </div>
  )
}
