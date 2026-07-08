# Clearness committee — bridge.ts, core.ts, student-resolution.ts, load.ts

Convened 2026-07-08 to investigate a wrong-student-loads bug (reported by Hallie, sticky to
ONE user, no clean repro — FERPA blocks a real one) and to sit the first standing static-analysis
practice for this repo. No FERPA data was read, requested, or used anywhere in this sitting —
all reasoning is over code paths and synthetic record IDs.

Standpoints: the four files themselves, first person, each reading its own corpus plus its
direct callers/consumers.

## Sense of the meeting

**No path was found, in any of the four files, that produces a wrong Canvas student *identity*
(wrong `studentId`).** The strict-ID resolution in `student-resolution.ts` is genuinely
collision-safe per its own header claim — three id↔id sources, no email/name fallback, fails
loud on exhaustion. The token-gating in `core.ts`/`load.ts` (the `stale(token)` check inside
`onUpdate`) is unconditional and field-agnostic, so unawaited fire-and-forget calls
(`resolveInstructor` at load.ts:207, `loadPriorCases` at load.ts:218) cannot leak a stale write
across a navigation regardless of what fields they touch.

The through-line all four lights converged on, independently and for the same reason: **the
committee kept finding "right ID, wrong/stale LABEL" seams, never "wrong ID" seams.** Three
distinct instances of this shape surfaced:

1. **student-resolution.ts's own finding (load-bearing):** `resolveStudent`'s orchestration
   (student-resolution.ts:139-184) can pair a `studentId` resolved from one source (e.g. Canvas
   enrollment) with `studentPronouns`/`studentName` fallback-carried from an *earlier*, different
   source (e.g. SF Account, via the `studentName: r.studentName ?? canvas.studentName` fallback
   at line 162). If the underlying SF data is internally inconsistent — a stale
   `PersonPronouns`/name on an Account whose `Canvas_User_ID__pc` didn't resolve — the dean sees
   the *correct* Canvas ID/link next to a *mismatched* display label. This is real, narrower than
   a wrong-student bug, and not previously named in the file's own header (which only guarantees
   ID-source collision-safety, not label consistency across sources).

2. **core.ts's independent finding:** the `stale(token)`/debounce/reentrancy machinery is sound
   for *data*, but under a slow machine/network the skip-reload guard and the 300-900ms debounce
   window can leave a *previous* record's data rendered on screen for a beat before the current
   navigation's `clearAllPageState()` runs. This is a rendering-timing artifact, not a data-mixing
   bug — but on a slow single machine (matches "sticky to ONE user") it could visually present as
   "wrong student loaded" to someone glancing mid-transition, self-correcting within under a
   second.

3. **bridge.ts's finding (orthogonal but real):** `bridge.ts`'s self-flagged arete violation
   (timeout swallows to `[]`/`{}`/`null`, indistinguishable from genuine empty) is confirmed real
   by grep, but bridge.ts is **not wired into the student-resolution pipeline at all** —
   `captureLabels`/`readAllFields`/`readField` have zero production callers; the only reference in
   the whole tree is `manifest.test.ts` checking the bundle path exists. It shares the word
   "algedonic" with Hallie's hunch but is not implicated in this bug.

None of the four lights manufactured a connection to seem relevant — bridge.ts explicitly said
"no, honestly no" to being implicated, and load.ts explicitly distinguished "the gate is safe
today" from "the pattern is fragile to a future edit," rather than declaring victory.

## Ranked hypotheses for the wrong-student bug (for the report to Hallie)

1. **Display-label mismatch, not identity mismatch** (student-resolution.ts:156-166,
   particularly line 162's `?? canvas.studentName` fallback). Most concrete, most testable
   without live data — could write a synthetic case where Account resolution partially succeeds
   (sets pronouns/name, no ID) and Enrollment resolution later supplies the real ID, and assert
   the final `canvas.studentName`/`studentPronouns` don't silently carry Account-sourced text
   next to Enrollment-sourced ID. **This is the strongest lead** — it's the only mechanism in the
   whole trace that can show the dean text describing a *different* identity than the one actually
   linked/looked-up, using only correct code paths and inconsistent (not corrupted) SF data.
2. **Perceived-wrong-student from render timing on a slow machine** (core.ts, see finding 2
   above). Consistent with "sticky to ONE user" (their machine/network is slow) but would
   self-correct, not persist — worth asking Hallie whether the report was a lasting wrong display
   or a flash.
3. **Unresolved-student silently hanging** (student-resolution.ts light's point 3): if an
   exception were thrown inside the `apply()` closure itself (student-resolution.ts:156-169,
   not wrapped in try/catch unlike the individual resolvers), `loadingStudent` could stay `true`
   forever with no `studentError` surfaced — a silent hang rather than a wrong student, but still
   an algedonic-channel gap worth closing. No evidence this has fired; named as a real unguarded
   seam.
4. **bridge.ts's timeout-swallow bug** — real, but ruled out as a cause here since bridge.ts has
   no production callers today.

None of these confirm the bug without live (FERPA-restricted) data. All four are testable
synthetically; #1 is the one this sitting recommends actually building a regression test for.

## Numbered holdouts

- **H1 (bridge.ts):** bridge.ts believes the committee will fixate on hardening its timeout
  signal because the docstring names it so cleanly, and will under-ask a bigger question: why do
  `captureLabels`/`readAllFields`/`readField` exist as exported, unconsumed API surface at all?
  Either this is dead code that should be removed (break-forward, no shims for corpses) or
  something that was meant to call it was never finished. Not resolved by this sitting — carried
  as a holdout for Hallie or the steward to decide, since "delete vs. finish the wiring" is a
  product-shape call, not a static-analysis one.
- **H2 (core.ts):** core.ts's holdout that the committee will treat "loader logic is correct" as
  sufficient to rule out wrong-student symptoms, without separately inspecting the token/guard
  discipline at the call site (core.ts owns discard decisions; the loaders don't). Addressed in
  synthesis above but re-flagged here since it's a standing methodological point for future
  sittings on this repo, not just this one.
- **H3 (student-resolution.ts):** cannot rule out, without live data, whether any real case has
  an Account with stale `PersonGenderIdentity`/`PersonPronouns` and a different, correct
  enrollment-resolved ID — the exact shape of hypothesis #1 above. This is the sitting's live,
  unresolved thread.
- **H4 (load.ts):** the unawaited-call safety (load.ts:207, 218) is a property of *today's* field
  usage inside `resolveInstructor`/`loadPriorCases`, not a static invariant. No type or lint
  enforces that a future edit to either function stays scoped to non-overlapping state keys. Not
  a live bug; a fragility flagged for the next person who touches either function.

## Taste deferrals (Hallie's call, not the committee's)

- **bridge.ts dead-code fate (H1 above)** — delete the unconsumed `captureLabels`/`readAllFields`/
  `readField` surface, or finish wiring something to use it. Fenced hard: no build either
  direction without a ruling.
- **Whether to eagerly fix the label/pronoun cross-source-fallback in student-resolution.ts (finding
  #1)** now, or wait for H3 to be confirmed against a real (redacted/synthetic-matched) case.
  The committee's own bar ("small, clean, testable, non-heuristic fix") is met by *stopping the
  cross-source fallback* (only ever use a name/pronoun from the SAME source that resolved the ID,
  never carry one forward from an earlier failed source) — this is buildable now if Hallie wants
  it; deferred here only because it wasn't explicitly requested as part of "fix if you find a
  clean root cause," and the committee is not fully certain this is *the* reported bug rather than
  *a* related latent one.

## Buildable now (no taste call needed) — DONE, same session

All three items below were built and verified in this sitting (labor + verify phases):

- **Fix + regression test**: `resolveStudent` (student-resolution.ts) now clears any
  Account-sourced `studentPronouns` before checking enrollment/contact, so a later source's
  resolved ID is never paired with an earlier, unresolved source's label. New test in
  `student-resolution.test.ts` ("account resolves pronouns but not ID...") proves this — verified
  to FAIL against the pre-fix code (confirmed by reverting the fix and re-running).
- **try/catch hardening**: `resolveStudent` now wraps its orchestration body
  (`resolveStudentInner`) in a try/catch that fails loud (`studentError` set,
  `loadingStudent: false`) on any unexpected throw not already absorbed by an individual
  resolver's own error handling. New test ("unexpected throw from orchestration itself...")
  proves this — verified to FAIL (throw propagates uncaught) against the pre-fix code.
- **load.ts comments**: added at load.ts:207 and :218, naming the unawaited-call invariant
  (safe today because `onUpdate` is gated on staleness regardless of which fields a patch
  touches; fragile if a future edit adds ordering-dependent reasoning to either callee).

Full suite: 172/172 green (170 prior + 2 new student-resolution tests). `tsc --noEmit` clean.

## Already done this session (separate from committee, feeds it)

- `src/content/core.ts`: hardened the skip-reload guard (was recordId-only, now recordId +
  objectType) — closes a latent (not currently exploitable on real SF data, since SF record IDs
  are unique per org) landmine the guard's own stated intent didn't actually enforce.
- `src/content/core.test.ts`: new file, first test coverage for the navigation-dispatch heart of
  the extension (previously zero). Two tests: (1) two back-to-back Case navigations resolve to
  non-mixed final state; (2) the objectType-guard regression, verified to fail against the
  pre-fix code.
- Full suite: 170/170 green (168 pre-existing + 2 new).

## Citations

- `src/content/bridge.ts:45-65` (timeout swallow), `:95-105` (unconsumed exports)
- `src/content/core.ts:245-249` (patched skip-reload guard), `:213-272` (doNavigateInner)
- `src/content/case/student-resolution.ts:139-184` (resolveStudent orchestration), `:156-169`
  (`apply()` closure, uncaught)
- `src/content/case/load.ts:121` (single `resolvedCoId`), `:140,174,189` (three
  `resolveCanvasAndStudent` call sites and their guards), `:207` (unawaited `resolveInstructor`),
  `:218` (unawaited `loadPriorCases`)
- `src/content/case/course-and-instructor.ts` (all `resolveInstructor` onUpdate call sites)
- `src/components/CanvasSection.tsx:69` (`studentName` is display-only, confirmed by grep)
