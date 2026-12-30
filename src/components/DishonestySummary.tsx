/**
 * DishonestySummary — academic dishonesty details from the case.
 */

import { Show } from "solid-js"
import { INCIDENT_LABELS } from "./caseViewHelpers"
import type { DishonestyState } from "../content/case/types"

export function DishonestySummary(props: { dishonesty: DishonestyState }) {
  const incident = props.dishonesty
  return (
    <article>
      <h3 class="ueu-label">Academic Dishonesty</h3>
      <div class="ueu-case-meta">
        <span class="ueu-pill" data-incident>{INCIDENT_LABELS[incident.incidentType] ?? incident.incidentType}</span>
      </div>
      <dl class="ueu-case-fields">
        <Show when={incident.courseOfferingName}>
          <dt>Course</dt><dd>{incident.courseOfferingName}</dd>
        </Show>
        <Show when={incident.assignmentName}>
          <dt>Assignment</dt><dd>{incident.assignmentName}</dd>
        </Show>
        <Show when={incident.instructor}>
          <dt>Instructor</dt><dd>{incident.instructor}</dd>
        </Show>
        <Show when={incident.severity}>
          <dt>Severity</dt><dd>{incident.severity}</dd>
        </Show>
      </dl>
    </article>
  )
}
