# Dean Tools — Codebase Guide

Chrome MV3 extension for UEU deans, advisors, and staff. Lives on Salesforce pages, surfaces Canvas data alongside case records.

## Architecture

```
src/
  background/index.ts       — Service worker. Proxies SF + Canvas API calls (cookie auth). Message router.
  page/
    page-bridge.ts          — Runs in the host page's JS context (NOT a content script); talks to bridge.ts via postMessage to read window globals (Lightning aura $A).
  content/
    index.ts                — Manifest entrypoint. Mounts overlay + starts core.
    core.ts                 — Heart. URL polling, navigation dispatch, dep wiring. State lives in state.ts, not here.
    state.ts                — Shared reactive state object, clear functions, applyPatch, navToken.
    overlay.tsx             — Shadow DOM mount for the Solid component tree.
    permissions.ts          — Extension storage: consent gate + settings.
    bridge.ts               — Content-side of the page bridge; injects src/page/page-bridge.ts and offers a promise API. (Known violation of its own arete: transport failures degrade to safe-default empties — not yet distinguishable from genuine empties. Flagged for future zergling.)
    capture.ts              — FERPA-safe DOM snapshot for support diagnostics.
    observer.ts             — Writes field-resolution edges to the rhizome graph (a sibling repo). Cross-process integration, not core.
    field-observer.ts       — Lazy trigger system for SF Lightning fields. Features register triggers, fire when their fields appear.
    student-courses.ts      — Canvas course → term-grouped views transform.

    case/    — case-page resolution pipeline (5 src + 5 test, at cap)
      types.ts                  — Shared type contract (LoadCaseDeps, CasePatch, ...). No runtime code.
      helpers.ts                — Pure functions: SOQL builder, record mapper, incident classifier, email matcher.
      student-resolution.ts     — Strict-identity student lookup: account → enrollment → contact. No email fallback.
      course-and-instructor.ts  — CO → Canvas course mapping; strict instructor resolution.
      load.ts                   — Orchestrator. COP → course → student → instructor.

    loaders/ — view-shaped data producers (4 src + 4 test)
      account.ts                — Student/instructor Account page loader.
      account-cases.ts          — Recent cases list for a student (bounded, sorted newest-first).
      canvas-messages.ts        — Canvas conversations between a student and an optional instructor.
      course-offering.ts        — CourseOffering page loader. Canvas roster primary, joined to SF Contacts strictly by Canvas User ID. Unmatched enrollments surface a loud roster-mismatch error. (Known v0.4.5 limitation: the SF SOQL relationship name to traverse Contact via CourseOfferingParticipant needs HEDA-aware path — currently all rosters show 100% unmatched. Fix pending verified SF schema.)

    sf/      — Salesforce integration layer (4 src + 1 test)
      api.ts                    — REST client; routes through background. (Was sfapi.ts.)
      dom.ts                    — Lightning DOM reader; PII hashed at the parse boundary. (Was salesforce.ts.)
      resolve.ts                — Field resolution: pick, diag, makeFieldAccessor.
      utils.ts                  — SF term-code cleanup (cleanTermName). (Was field-utils.ts.)

    overlay.css             — All styles (injected into Shadow DOM).
  components/
    Overlay.tsx             — Root shell. Permission gate, view routing, diagnostic builder, update check.
    CaseView.tsx            — Case page shell — composes sub-components below.
    HistoryDrawer.tsx       — Prior cases list with subtype filter chips.
    CanvasSection.tsx       — Canvas course links, student info, message viewer.
    DishonestySummary.tsx   — Academic dishonesty details.
    GradeAppealSummary.tsx  — Grade appeal details.
    InstructorCard.tsx      — Instructor info with Canvas links.
    CanvasUserLinks.tsx     — Shared Profile/Act-as/Grades links (deduped).
    DevTools.tsx            — Diagnostic panel, field dump, support messaging.
    FeedbackFooter.tsx      — Close, docs link, feedback form.
    AccountView.tsx         — Account page: courses by term, scores, case list, inbox.
    CourseOfferingView.tsx  — Course roster with grades.
    useStore.ts             — Reactive accessor factory for shared state.
    caseViewHelpers.ts      — Acronym helper, incident labels.
    safe-text.ts            — FERPA-safe hashing for diagnostics.
    format.ts               — Score formatting, LDA formatting, color helpers.
```

## Key Patterns

**Reactive state without a framework store.** `state` in core.ts is a plain object with a `listeners` Set. Components subscribe via `version` signal bumped on `state.notify()`. Accessors look like: `const field = () => { version(); return state.field }`. This is intentional — it's simple, greppable, and every Claude can read it immediately.

**Injected deps for loaders.** Each loader (load-case, load-account, etc.) takes a deps object with `getRecord`, `canvasFetch`, `isStale`, etc. This keeps loaders pure and testable. `core.ts` wires deps via `makeCaseDeps()`.

**Stale token pattern.** `navToken` increments on every navigation. Async operations capture it and bail via `stale(token)` if navigation moved on. Prevents stale writes from superseded page loads.

**Masquerade permission — ungated.** The Act-as link (and the inbox/messages buttons that rely on it) always renders. Earlier versions pre-flighted masquerade permission via `probeCanvasMasquerade`, cached the result, and gated UI on it — that logic was deleted because (a) any probe is a proxy for the real test, and (b) a transient failure could poison the cache and hide the button for users who actually had permission. Now the click itself is the test: if Canvas returns 401/403, the user sees Canvas's own error page. Louder, simpler, honest. Do not reintroduce a pre-flight permission check without a concrete bug that requires one.

**Canvas API auth.** Cookie-based, not OAuth. Background script reads `_csrf_token` from `unity.instructure.com`. No API keys in the extension. Session check via `canvas-session-check` message type.

**Identity joins.** When matching a person between SF and Canvas, use the Canvas User ID (stored on SF Account as `Canvas_User_ID__pc` and on SF Contact as `Canvas_User_ID__c`) as the identity key. Canvas enrollment records carry the same `user_id` — an id↔id comparison cannot collide. **Do not fall back to email or name matching** unless the SF record has no Canvas User ID declared (the "bootstrap" case, where email → Canvas search_users is used strictly with `findExactEmailMatch`). Name-joins and loose email-joins silently produce wrong-student bugs; if the declared Canvas ID doesn't match, surface a loud error rather than guessing.

**HEDA managed package on this org.** SF objects in this codebase use the `hed__` prefix for the Higher Education Data Architecture package — e.g. `hed__Contact__c` (FK on CourseOfferingParticipant), `hed__Contact__r` (traversal), `hed__Course_Offering__c`, `hed__Term__c`, `hed__Term__r.Name`. Loaders that traverse relationships need the `hed__` prefix to match the org's schema. The case-loader's `pick(cop, "ParticipantContactId", "hed__Contact__c", "ContactId", "Contact__c")` pattern is the right defensive shape: try the HEDA name first, then standard fallbacks. When in doubt about a relationship name, check `field-observer` / `pick` patterns in case/load.ts or grep for prior known-working SOQL — do NOT guess.

**Telos and Arete in file headers.** Files in src/content/ carry a top JSDoc block with three labeled lines: a one-line description (what it does), a Telos (what the file is for), and an Arete (what excellence at being this file looks like). The Arete can be aspirational — a file in known violation of its own arete is legible signal, not embarrassment (bridge.ts is the canonical example). Convention is documented in `~/repos/agent-frames/lings/hatchery-accounting.md` including the celebrated-suppression test ("is the failure hidden from a caller still listening?") and the cap-of-5 rule for directory-level Telos.

**Canvas host is a compile-time constant.** `CANVAS_HOST` in constants.ts and the manifest's `host_permissions` are both baked to `unity.instructure.com` by design, not configuration — this is a single-org internal tool.

## When Adding State

1. Add the field to `state` in state.ts
2. Add it to `clearAllPageState()` in state.ts (this is the **sole authority** for state resets — loaders do not clear state)
3. If it comes from a loader via `CasePatch`, add it to the `CasePatch` interface in case-types.ts AND the `applyPatch` function in state.ts
4. Add the accessor in the relevant view component via `get("fieldName")`
5. **Always use `get()` reactive accessors in JSX** — never read `state.*` directly in `<Show when=...>` or other reactive positions (Solid won't track plain property reads)

## Who Uses This

Six user classes — see [docs/users.md](docs/users.md) for the full picture. Summary: Dean (case adjudicator), Advisor (longitudinal student view), Coordinator (course-level ops), Staff without masquerade, New user (no Canvas session), and Claude (codebase contributor). The extension doesn't model roles — it models permissions. Understanding who's behind those permissions shapes what we build.

## Build + Dev

```bash
npm run dev       # watch mode
npm run build     # production → dist/chrome/
npm test          # vitest
```

`@ueu/canvas-alkahest` and `alkahest-ts` are `file:../` deps — clone `ueu-canvas-alkahest` and `alkahest-ts` as siblings of this repo before `npm install`, or Rollup fails to resolve them.

Load `dist/chrome/` as unpacked extension in chrome://extensions (Developer mode).

## Canvas API Host

All Canvas calls go to `unity.instructure.com`. Hardcoded in background/index.ts and core.ts.
