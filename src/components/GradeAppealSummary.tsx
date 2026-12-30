/**
 * GradeAppealSummary — grade appeal details from the case.
 */

import { Show } from "solid-js"
import type { GradeAppealState } from "../content/case/types"

export function GradeAppealSummary(props: { gradeAppeal: GradeAppealState }) {
  const appeal = props.gradeAppeal
  return (
    <article>
      <h3 class="ueu-label">Grade Appeal</h3>
      <dl class="ueu-case-fields">
        <Show when={appeal.courseOfferingName}>
          <dt>Course</dt><dd>{appeal.courseOfferingName}</dd>
        </Show>
        <Show when={appeal.currentGrade}>
          <dt>Current Grade</dt><dd>{appeal.currentGrade}</dd>
        </Show>
        <Show when={appeal.changedGrade}>
          <dt>Changed To</dt><dd>{appeal.changedGrade}</dd>
        </Show>
        <Show when={appeal.decisionStatus}>
          <dt>Decision</dt><dd>{appeal.decisionStatus}</dd>
        </Show>
        <Show when={appeal.instructor}>
          <dt>Instructor</dt><dd>{appeal.instructor}</dd>
        </Show>
      </dl>
    </article>
  )
}
