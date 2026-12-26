# Phase 0 — Launch Spec: Demo Storyboard & Claims Audit (`docs/launch-spec.md`)

> **Date:** 2026-12-27 (revised for triage-only v1 after Phase 0 `<10%` gate) · **README:** [README.md](../README.md)
> **Purpose:** Lock the user-facing offline demo and ensure every claim/number in `README.md` maps to a verifiable metric, dataset, and phase before Phase 1 coding starts.

---

## 1. Demo Storyboard (`npx healgate demo`, offline triage replay)

**Banner printed at start of run (mandatory honesty rule):**

```text
[DEMO: replaying recorded golden traces — no API key, no browser, no edits to your repo]
[Run on your own Playwright suite with: npx healgate triage]
```

**Target runtime:** `< 5 s` on a cold machine with no Chromium download and no network access.

### Scene 1 — Silent App Error Blocked (`APP_ERROR`)

- **Fixture:** `pw1.66-v10-graphql-200-errors.zip` _(plus `pw1.66-v10-rsc-flight-error.zip` summary line for Next.js Server Action `text/x-component` frames)_.
- **What the viewer sees:**
  - Test timed out waiting for `getByRole('button', { name: 'Submit' })`.
  - HTTP status was `200 OK` (fools naive status-code checks).
  - Redacted body extracted from `trace.zip` shows `{"data":null,"errors":[{"message":"Inventory lock failed","extensions":{"code":"CONFLICT"}}]}` — while `Authorization` and `Set-Cookie` headers are redacted (`[REDACTED:authorization]`, `[REDACTED:set-cookie]`).
  - Verdict: **`[APP_ERROR]` · Pre-Heal Gate: BLOCKED.**
  - Cited evidence IDs: `network[2]`, `step:spike.spec.mjs:8:62`.
- **Takeaway (3 seconds):** _"A `200 OK` isn't a green backend—healgate stops you or your AI agent from masking it."_

### Scene 2 — Error Boundary DOM Collapse Blocked (`APP_ERROR` — heuristic)

- **Fixture:** `pw1.66-v10-boundary-collapse.zip` (no uncaught `pageerror`, no `5xx` — only a React Error Boundary console error + sudden DOM collapse leaving a clickable `"Retry"` button).
- **What the viewer sees:**
  - Baseline `frame-snapshot` vs pre-failure snapshot detects sudden DOM collapse + fallback text `"Something went wrong"` + boundary `console.error`.
  - Verdict: **`[APP_ERROR]` (Error Boundary heuristic, confidence: high) · Pre-Heal Gate: BLOCKED.**
  - Cited evidence IDs: `console[0]`, `dom:collapse`, `errorBoundaryHeuristic`.
- **Takeaway (3 seconds):** _"No `500`, no `pageerror`, clickable `"Retry"` button on screen—still blocked as an app crash."_

### Scene 3 — Diff-Proven UI Drift Identified (`UI_DRIFT`)

- **Fixture:** `pw1.66-v10-renamed-button-clean.zip` + bundled fixture `git diff` (`- <button>Submit</button>` / `+ <button>Create Project</button>`).
- **What the viewer sees:**
  - Clean app-origin network, console, `pageerror`, and Error Boundary checks.
  - `git diff` correlator finds `EXACT_RENAME`: `'Submit'` → `'Create Project'`.
  - DOM/ARIA snapshot confirms `button "Create Project"` exists once.
  - Verdict: **`[UI_DRIFT]` · Pre-Heal Gate: SAFE TO HEAL.**
  - Prints cited diff reference (`diff:Button.tsx:14`) and exact suggested 1-line locator change (read-only; v1 never mutates files).
- **Takeaway (3 seconds):** _"Only when signals are spotless AND the PR diff proves the rename."_

_(AST guard cheat-rejection & live auto-fix PR scenes move to v1.1 if/when Phase 2 auto-fix ships.)_

### Side-by-Side Launch Clip Framing (25s, Phase 3)

- **Left pane:** Scene 1 (`200 OK` GraphQL `errors[]` → `APP_ERROR`, heal blocked, redacted headers) + quick flash of Scene 2 (Error Boundary collapse).
- **Right pane:** Scene 3 (clean signals + matching `git diff` → `UI_DRIFT`, cited diff ref + suggested update).
- **Closing card:** `npx healgate demo` + link to reproducible `evals/triage-corpus/`.

---

## 2. Claims → Metrics Audit Table (`README.md`)

Every capability or numerical claim in [README.md](../README.md) must have a row below. Claims without a measurable backing were cut or deferred.

| README Claim                                                                                                                                             | Metric / Proof Artifact                                                                                   | Dataset                                                    | Produced In                             | Current Status                                                                 |
| :------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------- | :-------------------------------------- | :----------------------------------------------------------------------------- |
| "Zero tokens on normal runs; no LLM required for v1"                                                                                                     | Zero network/LLM calls in `@healgate/reporter` and `healgate`; CI dep audit confirms no AI SDK            | CI dependency audit + unit tests                           | Phase 1                                 | Planned                                                                        |
| "`@healgate/reporter` depends only on `fflate`"                                                                                                          | `package.json` + tarball dep check (`dependencies === ["fflate"]`)                                        | Published tarball                                          | Phase 1 / 3                             | Planned                                                                        |
| "Zero native dependencies"                                                                                                                               | CI guard fails on `node-gyp`, `binding.gyp`, `better-sqlite3`, install scripts                            | Lockfile + tarballs                                        | Phase 1 / 3                             | Planned                                                                        |
| "Node.js `>= 20`, Playwright `>= 1.57.0` (`v8–v10`)"                                                                                                     | Golden traces recorded on `1.57.0` (`v8`), `1.63.0` (`v9`), `1.66.1` (`v10`); Node 20 & 22 verified in CI | `packages/core/test/fixtures/golden/`                      | Phase 0 (traces) / Phase 1 (Node 20 CI) | `v8`/`v9`/`v10` verified; Node 20 CI pending Phase 1.1                         |
| "`npx healgate demo` — no API key, no browser, no repo setup"                                                                                            | Cold-run smoke test from `npm pack` tarball in clean temp dir without Chromium                            | Bundled golden traces                                      | Phase 3                                 | Planned                                                                        |
| "Redacts secrets before persistence & PR comments"                                                                                                       | Canary-secret tests across headers, URLs, JSON, form bodies, RSC frames, PR comments (`0` leaks)          | Unit + Action integration test                             | Phase 1 / 3                             | Plaintext exposure confirmed in Phase 0; redactor pending Phase 1              |
| "Catches silent HTTP `200` GraphQL `errors[]`, RSC Flight errors, Error Boundary collapse"                                                               | Extractor + signal-classifier tests on golden fixtures + dev set + triage eval set                        | `golden/*.zip` + `evals/dev-set/` + `evals/triage-corpus/` | Phase 0 (capture) / Phase 1             | Capture verified on `v8`/`v9`/`v10` (`.htc` noted); classifier pending Phase 1 |
| "Why v1 is triage-only: `4.3%–8.5%` (`2–4/47`) single-spec literal renames; `40.4%` dynamic/component; `36.2%` multi-file/POM; `14.9%` value assertions" | Unbiased commit mining + manual review + clustering/single-annotator caveats                              | `evals/corpus/` (`n=47`, 13 repos)                         | **Phase 0 (Step 0.3)**                  | **Measured** ([corpus-findings.md](./corpus-findings.md))                      |
| "Triage classifier accuracy & false-`UI_DRIFT` rate"                                                                                                     | Confusion matrix + 95% CIs on real labeled failures                                                       | `evals/triage-corpus/` (`target 30–50`)                    | Phase 1                                 | Placeholder (_TBD_)                                                            |
| "Comment-only GitHub Action (`contents: read`, `pull-requests: write`)"                                                                                  | End-to-end Action test in disposable GitHub repo (incl. fork PR & shallow clone)                          | Real GitHub test repo                                      | Phase 3                                 | Planned                                                                        |

### Claims Deliberately Excluded / Cut

- ❌ _"Auto-heals broken Playwright tests"_ / _"Opens AST-validated Auto-Fix PRs"_ in v1 — cut after Phase 0 measured `4.3%–8.5%` (`<10%` gate); deferred to v1.1.
- ❌ _"Fix precision/recall on frozen `held-out` (`n = 19`)"_ — cut because `held-out` has only `1–2` in-scope positives (statistically meaningless) and 5 repos represent 63.8% of cases.
- ❌ _"14.9% ARIA role swaps"_ — cut after audit caught double-counting multi-spec cases + a non-role `aria-label` case (`4/47 = 8.5%` single-spec, `2/47 = 4.3%` multi-spec).
- ❌ _"0% false heals"_ (unqualified) — violates Claims Policy.
- ❌ _"Supports Playwright `1.4x–1.6x+`"_ — narrowed to `>= 1.57.0` (`v8–v10`).
- ❌ _"Extracts `trace.zip` in `<250ms`"_ / _"48 MB real trace"_ — 48–50 MB tests are synthetic; omitted from README headline until Phase 1 benchmarks real traces.
