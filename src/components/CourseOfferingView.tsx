/**
 * CourseOfferingView — roster + grades for a CourseOffering page.
 *
 * Shows instructor, Canvas course link, and enrolled students with
 * current scores, grades, and last activity dates.
 */

import { GradingAccess } from "./GradingAccess"
import { createSignal, Show, For } from "solid-js"
import type { EnrolledStudent } from "../content/loaders/course-offering"
import { scoreColor, formatScore, formatLda } from "./format"
import { useSessionPoll, useStore } from "./useStore"
import { CANVAS_URL, isGradingOrigin } from "../constants"

type SortKey = "name" | "score" | "lda"

export function CourseOfferingView() {
  const get = useStore()

  const [sortKey, setSortKey] = createSignal<SortKey>("name")
  const [sortAsc, setSortAsc] = createSignal(true)

  const data = get("offeringData")
  const loading = get("loading")
  const error = get("error")
  useSessionPoll(() => data()?.error === "canvas-session-required")

  function toggleSort(key: SortKey) {
    if (sortKey() === key) setSortAsc(a => !a)
    else { setSortKey(key); setSortAsc(key === "name") }
  }

  const rosterStats = () => {
    const offering = data()
    if (!offering || offering.students.length === 0) return null
    const students = offering.students
    const withScores = students.filter(s => s.currentScore !== null)
    const avg = withScores.length > 0
      ? withScores.reduce((sum, s) => sum + s.currentScore!, 0) / withScores.length
      : null
    const below70 = withScores.filter(s => s.currentScore! < 70).length
    const now = Date.now()
    const fourteenDays = 14 * 24 * 60 * 60 * 1000
    const inactive = students.filter(student => {
      if (!student.lastActivityAt) return false
      return now - new Date(student.lastActivityAt).getTime() > fourteenDays
    }).length
    return { total: students.length, withScores: withScores.length, avg, below70, inactive }
  }

  const sorted = () => {
    const offering = data()
    if (!offering) return []
    const students = [...offering.students]
    const key = sortKey()
    const asc = sortAsc()
    students.sort((a, b) => {
      let cmp = 0
      if (key === "name") cmp = a.name.localeCompare(b.name)
      else if (key === "score") cmp = (a.currentScore ?? -1) - (b.currentScore ?? -1)
      else if (key === "lda") cmp = (a.lastActivityAt ?? "").localeCompare(b.lastActivityAt ?? "")
      return asc ? cmp : -cmp
    })
    return students
  }

  function SortHeader(props: { label: string; key: SortKey }) {
    const active = () => sortKey() === props.key
    function arrow() {
      if (!active()) return ""
      return sortAsc() ? " ↑" : " ↓"
    }
    return (
      <th
        class="ueu-roster-th"
        classList={{"ueu-roster-th-active": active()}}
        onClick={() => toggleSort(props.key)}
      >
        {props.label}{arrow()}
      </th>
    )
  }

  return (
    <div>
      <Show when={loading()}>
        <p class="ueu-muted">Loading...</p>
      </Show>

      <Show when={error()}>
        <p class="ueu-error">{error()}</p>
      </Show>

      <Show when={data()}>
        {offering => (
          <>
            {/* Header */}
            <Show when={offering().offeringName}>
              <h3 class="ueu-label">{offering().offeringName}</h3>
            </Show>

            <Show when={offering().termName}>
              <p class="ueu-muted" style={{"margin": "0 0 0.5rem"}}>{offering().termName}</p>
            </Show>

            {/* Instructor + Canvas link */}
            <div class="ueu-co-meta">
              <Show when={offering().instructorName}>
                <span class="ueu-co-instructor">
                  <span class="ueu-muted">Instructor: </span>
                  {offering().instructorName}
                </span>
              </Show>
              <Show when={offering().canvasCourseUrl}>
                <a
                  href={offering().canvasCourseUrl!}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ueu-canvas-link"
                >
                  Canvas &rarr;
                </a>
              </Show>
            </div>

            <Show keyed when={isGradingOrigin(location.origin) && Number(offering().canvasCourseId)}>
              {course => <GradingAccess course={course} offeringId={offering().offeringId} />}
            </Show>

            <Show when={offering().error === "canvas-session-required"}>
              <div class="ueu-canvas-session-prompt">
                <p>Canvas session required for grades.</p>
                <p>
                  <a href={CANVAS_URL} target="_blank" rel="noopener noreferrer">
                    Open Canvas
                  </a>
                  {" "}and log in.
                </p>
              </div>
            </Show>

            {/* Roster */}
            <Show when={offering().students.length > 0}>
              <div class="ueu-roster-summary">
                <span>{rosterStats()?.total} students</span>
                <Show when={rosterStats()?.avg !== null}>
                  <span class="ueu-roster-stat">
                    avg <strong style={{"color": scoreColor(rosterStats()!.avg!)}}>{rosterStats()!.avg!.toFixed(1)}%</strong>
                  </span>
                </Show>
                <Show when={rosterStats()?.below70! > 0}>
                  <span class="ueu-roster-stat ueu-roster-warn">
                    {rosterStats()!.below70} below 70%
                  </span>
                </Show>
                <Show when={rosterStats()?.inactive! > 0}>
                  <span class="ueu-roster-stat ueu-roster-warn">
                    {rosterStats()!.inactive} inactive 14d+
                  </span>
                </Show>
              </div>
              <table class="ueu-roster">
                <thead>
                  <tr>
                    <SortHeader label="Name" key="name" />
                    <SortHeader label="Score" key="score" />
                    <SortHeader label="Last Active" key="lda" />
                  </tr>
                </thead>
                <tbody>
                  <For each={sorted()}>
                    {(student: EnrolledStudent) => (
                      <tr class="ueu-roster-row">
                        <td class="ueu-roster-name">
                          <Show when={student.accountId} fallback={<span>{student.name}</span>}>
                            <a
                              href={`/lightning/r/Account/${student.accountId}/view`}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="ueu-case-link"
                            >
                              {student.name}
                            </a>
                          </Show>
                        </td>
                        <td class="ueu-roster-score" style={{"color": scoreColor(student.currentScore)}}>
                          {formatScore(student.currentScore)}
                          <Show when={student.currentGrade}>
                            <span class="ueu-grade" style={{"margin-left": "0.25rem"}}>{student.currentGrade}</span>
                          </Show>
                        </td>
                        <td class="ueu-roster-lda">{formatLda(student.lastActivityAt)}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>

            <Show when={!offering().error && offering().students.length === 0 && !loading()}>
              <p class="ueu-muted">No enrolled students found.</p>
            </Show>
          </>
        )}
      </Show>

      <Show when={!loading() && !data() && !error()}>
        <p class="ueu-muted">Loading course...</p>
      </Show>
    </div>
  )
}
