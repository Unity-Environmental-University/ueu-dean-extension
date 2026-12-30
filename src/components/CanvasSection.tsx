/**
 * CanvasSection — Canvas course links, student info, and message viewer.
 */

import { Show, For } from "solid-js"
import { loadConversations } from "../content/core"
import { formatLda } from "./format"
import { CanvasUserLinks } from "./CanvasUserLinks"
import type { useStore } from "./useStore"

export function CanvasSection(props: {
  get: ReturnType<typeof useStore>
}) {
  const canvas = props.get("canvas")
  const loadingCO = props.get("loadingCourseOffering")
  const loadingStudent = props.get("loadingStudent")
  const courseOfferingError = props.get("courseOfferingError")
  const studentError = props.get("studentError")
  const instructor = props.get("instructor")
  const conversations = props.get("conversations")
  const loadingConversations = props.get("loadingConversations")
  const conversationError = props.get("conversationError")

  return (
    <>
      <Show when={loadingCO()}>
        <p class="ueu-loading">Loading course&hellip;</p>
      </Show>
      <Show when={courseOfferingError()}>
        <p class="ueu-warn">{courseOfferingError()}</p>
      </Show>
      <Show when={canvas()}>
        {details => (
          <article>
            <h3 class="ueu-label">Canvas</h3>
            <div class="ueu-canvas-links">
              <a href={details().url} target="_blank" rel="noopener noreferrer" class="ueu-canvas-link">
                Course &rarr;
              </a>
              <a href={`${details().url}/gradebook`} target="_blank" rel="noopener noreferrer" class="ueu-canvas-link">
                Gradebook &rarr;
              </a>
              <Show when={details().enrollmentUrl}>
                <a href={details().enrollmentUrl!} target="_blank" rel="noopener noreferrer" class="ueu-canvas-link" style={{"color": "#999", "font-size": "0.8rem"}}>
                  Enrollment &rarr;
                </a>
              </Show>
            </div>
            <Show when={loadingStudent()}>
              <p class="ueu-loading" style={{"margin-top": "0.5rem"}}>Looking up student&hellip;</p>
            </Show>
            <Show when={studentError() === "canvas-session-required"}>
              <div class="ueu-canvas-session-prompt">
                <p>Student lookup requires an active Canvas session.</p>
                <p>
                  <a href={details().url} target="_blank" rel="noopener noreferrer">
                    Open Canvas
                  </a>
                  {" "}in another tab and log in — this will update automatically.
                </p>
              </div>
            </Show>
            <Show when={studentError() && studentError() !== "canvas-session-required"}>
              <p class="ueu-warn">{studentError()}</p>
            </Show>
            <Show when={details().studentId || details().studentName}>
              <h3 class="ueu-label" style={{"margin-top": "0.75rem"}}>Student</h3>
              <p class="ueu-muted" style={{"margin-bottom": "0.4rem"}}>
                {details().studentName}
                <Show when={details().studentPronouns}>
                  {" "}<span class="ueu-pronouns">({details().studentPronouns})</span>
                </Show>
              </p>
              <Show when={details().lastActivityAt}>
                <div class="ueu-lda-banner">
                  <span class="ueu-lda-label">Last activity in this course</span>
                  <span class="ueu-lda-value">{formatLda(details().lastActivityAt ?? null)}</span>
                </div>
              </Show>
              <Show when={details().studentId}>
                <CanvasUserLinks
                  userId={details().studentId!}
                  courseId={details().courseId}
                  showGrades
                />
              </Show>
            </Show>
          </article>
        )}
      </Show>

      {/* Messages */}
      <Show when={canvas()?.studentId && instructor()?.canvasId}>
        <article>
          <h3 class="ueu-label">Messages</h3>
          <Show when={!conversations() && !loadingConversations()}>
            <button
              class="ueu-btn-messages"
              onClick={() => loadConversations(canvas()!.studentId!, instructor()!.canvasId!)}
            >
              View instructor ↔ student messages
            </button>
          </Show>
          <Show when={loadingConversations()}>
            <p class="ueu-loading">Loading messages&hellip;</p>
          </Show>
          <Show when={conversationError()}>
            <p class="ueu-warn">{conversationError()}</p>
          </Show>
          <Show when={conversations()}>
            {convos => (
              <Show
                when={convos().length > 0}
                fallback={<p class="ueu-muted">No messages found between student and instructor.</p>}
              >
                <For each={convos()}>
                  {convo => (
                    <div class="ueu-convo">
                      <div class="ueu-convo-header">
                        <span class="ueu-convo-subject">{convo.subject || "(no subject)"}</span>
                        <span class="ueu-convo-count">{convo.message_count} msg{convo.message_count !== 1 ? "s" : ""}</span>
                      </div>
                      <div class="ueu-convo-messages">
                        <For each={[...convo.messages].reverse().filter(m => !m.generated)}>
                          {msg => {
                            const author = convo.participants.find(p => p.id === msg.author_id)
                            const createdAt = new Date(msg.created_at)
                            const dateStr = createdAt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
                            return (
                              <div class="ueu-msg">
                                <div class="ueu-msg-meta">
                                  <span class="ueu-msg-author">{author?.full_name ?? author?.name ?? `User ${msg.author_id}`}</span>
                                  <span class="ueu-msg-date">{dateStr}</span>
                                </div>
                                <p class="ueu-msg-body">{msg.body}</p>
                              </div>
                            )
                          }}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            )}
          </Show>
        </article>
      </Show>
    </>
  )
}
