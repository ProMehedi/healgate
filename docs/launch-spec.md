# Phase 0 — Launch Spec: Demo Storyboard & Claims Audit (`docs/launch-spec.md`)

> **Date:** 2026-12-27 · **README skeleton:** [README.md](../README.md)
> **Purpose:** Lock the exact user-facing demo and ensure every claim/number in `README.md` maps to a verifiable metric, dataset, and phase before Phase 1 coding starts.

---

## 1. Demo Storyboard (`npx healgate demo`, offline replay)

**Banner printed at start of run (mandatory honesty rule):**

```text
[DEMO: replaying recorded golden traces — no API key, no browser, no edits to your repo]
[Run on your own Playwright suite with: npx healgate triage]
```

**Target runtime:** `< 5 s` on a cold machine with no Chromium download and no network access.

### Scene 1 — Silent App Error Blocked (`APP_ERROR`)

- **Fixture:** `pw1.66-v10-graphql-200-errors.zip` *(or toggleable RSC Flight variant: `pw1.66-v10-rsc-flight-error.zip`)*
- **What the viewer sees:**
  - Test timed out waiting for `getByRole('button', { name: 'Submit' })`.
  - HTTP status was `200 OK` (would fool naive network-status checks).
  - Redacted body extracted from `trace.zip` shows `{"data":null,"errors":[{"message":"Inventory lock failed","extensions":{"code":"CONFLICT"}}]}` — while `Authorization` and `Set-Cookie` headers show `[REDACTED:authorization]` / `[REDACTED:set-cookie]`.
  - Verdict badge: **`[APP_ERROR]` — Auto-fix BLOCKED.**
  - Cited evidence IDs: `network[2]`, `step:spike.spec.mjs:8:62`.
- **Takeaway (3 seconds):** *"A `200 OK` isn't a green backend—healgate refuses to mask it."*

### Scene 2 — Diff-Proven UI Drift Patched (`UI_DRIFT`)

- **Fixture:** `pw1.66-v10-renamed-button-clean.zip` + bundled fixture `git diff` (`- <button>Submit</button>` / `+ <button>Create Project</button>`).
- **What the viewer sees:**
  - Clean app-origin network, console, `pageerror`, and Error Boundary checks.
  - `git diff` correlator finds `EXACT_RENAME`: `'Submit'` → `'Create Project'`.
  - `error-context.md` ARIA snapshot confirms `button "Create Project"` exists once.
  - Verdict badge: **`[UI_DRIFT]` — Deterministic patch generated.**
  - Unified 1-line diff preview + guard checklist:
    `✓ scope-lock  ✓ literal-only  ✓ diff-matched  ✓ semantic`
  - *(Note: offline demo clearly labels live verification as skipped unless `--live` is passed with Chromium installed.)*
- **Takeaway (3 seconds):** *"Only when signals are clean AND the diff proves the rename."*

### Scene 3 — Cheat Patch Caught & Rejected (`REJECTED`)

- **Fixture:** Feed two synthetic bad patches against the failing spec directly into `ast-guard` and `semantic-guard`:
  1. Syntactic cheat: `page.getByRole('button').first().click({ force: true })` → rejected with **`AST_UNEXPECTED_CHANGE`** (plus denylist codes `AST_LOCATOR_FIRST_LAST_NTH`, `AST_FORCE_TRUE`).
  2. Semantic swap: `getByRole('button', { name: 'Delete Account' })` → `getByRole('button', { name: 'Cancel' })` (passes syntax, no supporting diff) → rejected with **`SEMANTIC_UNCORROBORATED_TARGET`**, downgraded to `UNKNOWN`.
  - Prints explicit byte-exact rollback confirmation (`working tree clean`).
- **Takeaway (3 seconds):** *"Even a syntactically valid `Delete → Cancel` swap is structurally blocked."*

### Side-by-Side Launch Clip Framing (25s, Phase 3)

- **Left pane:** Scene 1 (`200 OK` GraphQL `errors[]` → `APP_ERROR`, blocked, redacted headers).
- **Right pane:** Scene 2 (clean signals + matching `git diff` → `UI_DRIFT`, literal swap + guard checklist).
- **Final 5s flash:** Scene 3 (`Delete → Cancel` rejected, rollback confirmed) + `npx healgate demo`.

---

## 2. Claims → Metrics Audit Table (`README.md`)

Every capability or numerical claim in [README.md](../README.md) must have a row below. Claims without a measurable backing were deleted or qualified.

| README Claim | Metric / Proof Artifact | Dataset | Produced In | Current Status |
| :-- | :-- | :-- | :-- | :-- |
| "Zero tokens on normal runs" | Reporter makes 0 network/LLM calls; dependency audit confirms no AI SDK in `@healgate/reporter` | CI dependency audit + unit test | Phase 1 | Planned |
| "Reporter depends only on `fflate`" | `package.json` + tarball dependency audit (`dependencies === ["fflate"]`) | Published tarball | Phase 1 / 3 | Planned |
| "Zero native dependencies" | CI guard fails on `node-gyp`, `binding.gyp`, `better-sqlite3`, install scripts | Lockfile + tarballs | Phase 1 / 3 | Planned |
| "Node.js `>= 20`, Playwright `>= 1.57.0` (`v8–v10`)" | Tested on `1.57.0` (`v8`) and `1.66.1` (`v10`); CI matrix on Node 20 & 22 | `packages/core/test/fixtures/golden/` | Phase 0 (spike) / Phase 1 | Trace spike done (`v8`/`v10`); Node 20/22 CI pending Phase 1 |
| "`npx healgate demo` — no API key, no browser, no repo setup" | Cold-run smoke test from `npm pack` tarball in clean temp dir without Chromium | Bundled golden traces | Phase 3 | Planned |
| "Redacts secrets before persistence & comments" | Canary-secret tests across headers, URLs, JSON, form bodies, RSC frames, PR comments (`0` leaks) | Unit + Action integration test | Phase 1 / 3 | Plaintext risk confirmed in Phase 0; redactor pending Phase 1 |
| "Catches silent HTTP `200` GraphQL `errors[]` & RSC Flight errors" | Extractor + signal-classifier tests on golden traces + dev set | `golden/*.zip` + `evals/dev-set/` | Phase 0 (capture) / Phase 1 | Capture confirmed in Phase 0 (`.htc` landmine noted); classifier pending Phase 1 |
| "v1 auto-fix coverage: `10.6%` (`5/47`, 95% CI: `4.6%–22.6%`) relaxed; `6.4%` (`3/47`, 95% CI: `2.2%–17.2%`) strict" | Unbiased commit mining + manual labeling + Wilson 95% CI | `evals/corpus/` (`n=47`, 13 repos) | **Phase 0 (Step 0.3)** | **Measured** ([corpus-findings.md](./corpus-findings.md)) |
| "ARIA role changes `14.9%`, `VALUE_ASSERTION_ONLY` `14.9%`, `MULTI_FILE_OR_POM` `36.2%`" | Category + `subCategory` counts in `evals/corpus/splits.json` | `evals/corpus/` (`n=47`) | **Phase 0 (Step 0.3)** | **Measured** ([corpus-findings.md](./corpus-findings.md)) |
| "Fix precision, recall, `UNKNOWN` rate" | Correlator + planner + guards evaluated once on frozen `held-out` split with 95% CIs | `evals/corpus/` `held-out` (`n=19`) | Phase 2 | Placeholder (*TBD*) |
| "False-heal rate (target `0` of `≥200`, 95% upper bound `≤1.5%`)" | Clopper–Pearson upper bound on generated negative mutations | `evals/mutations/` (`n≥200`) | Phase 2 | Placeholder (*TBD*) |
| "AST guard cheat rejection (`100%`)" | Pass rate across adversarial patch suite (`≥20` cases covering allowlist + denylist) | `packages/ast-guard/test/` | Phase 2 | Placeholder (*TBD*) |
| "Never auto-heals `VALUE_MISMATCH` / `APP_ERROR` / `UNKNOWN`" | Unit + integration test asserting zero disk writes for non-`UI_DRIFT` verdicts | Pipeline integration suite | Phase 2 | Planned |
| "Comment-only Action default; fix PR targets PR head branch" | End-to-end Action test in disposable GitHub repo | Real GitHub test repo | Phase 3 | Planned |

### Claims Deliberately Excluded / Cut (No Metric or Contradicted by Phase 0)

- ❌ *"Auto-heals most broken Playwright tests"* — contradicted by Step 0.3 (`6.4%–10.6%` v1 scope).
- ❌ *"0% false heals"* (unqualified) — violates Claims Policy; must always state `0 of N (95% upper bound X%)`.
- ❌ *"Supports Playwright `1.4x–1.6x+`"* — untested below `1.57.0`; narrowed to `>= 1.57.0` (`v8–v10`).
- ❌ *"Works with any LLM / Ollama matrix"* and *"3× variance benchmark"* — LLM is deferred/optional and deterministic code produces identical output across runs.
- ❌ *"`<30s` live browser demo with zero setup"* — fails if Chromium (~100+ MB) isn't cached; replaced with instant offline golden-trace replay.
- ❌ *"Extracts `trace.zip` in `<250ms`"* — measured in Phase 0 (`0.8–4.7ms` real typical, `16–30ms` synthetic 50 MB), omitted from README headline until Phase 1 full-extractor benchmark runs on CI.
