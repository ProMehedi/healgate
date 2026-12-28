<div align="center">

# healgate

**Describe Playwright tests in plain English once with AI — run them forever at $0 tokens, protected by a deterministic Pre-Heal Gate.**

[![CI](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml/badge.svg)](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml)
[![npm healgate](https://img.shields.io/npm/v/healgate?label=healgate)](https://www.npmjs.com/package/healgate)
[![npm @healgate/reporter](https://img.shields.io/npm/v/%40healgate%2Freporter?label=%40healgate%2Freporter)](https://www.npmjs.com/package/@healgate/reporter)
[![npm @healgate/studio](https://img.shields.io/npm/v/%40healgate%2Fstudio?label=%40healgate%2Fstudio)](https://www.npmjs.com/package/@healgate/studio)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](./package.json)
[![Playwright >=1.57](https://img.shields.io/badge/playwright-%3E%3D1.57.0-45ba4b.svg)](./docs/spike-findings.md)

[Local AI QA Studio (`healgate studio`)](#local-ai-qa-studio-zero-token-runs) · [35ms offline demo](#try-the-offline-demo-no-setup) · [Drop-in CI setup](#30-second-drop-in-setup) · [GitHub Action](./packages/action/README.md) · [Benchmarks](#measured-evidence--benchmarks)

</div>

---

## Why healgate?

A Playwright test times out waiting for `getByRole('button', { name: 'Submit' })`.

- Maybe the API returned **`200 OK`** with GraphQL `errors[]` or a Next.js Server Action (`text/x-component`) crash.
- Maybe a React Error Boundary collapsed the page and rendered a clickable **`Retry`** button (no `500`, no `pageerror`).
- Or maybe a developer actually renamed `Submit` → `Create Project` in this PR.

Naive AI test healers and self-healing locators look at the broken DOM and **silently rewrite your test to pass — hiding a real bug**.

**`healgate`** is a deterministic, **zero-token** pre-heal evidence gate for Playwright. It inspects redacted `trace.zip` artifacts and your PR's `git diff` to separate **`APP_ERROR`**, **`VALUE_MISMATCH`**, **`FLAKE`**, **`UI_DRIFT`**, and **`UNKNOWN`** — with cited evidence IDs and zero LLM calls.

- **Zero tokens. Zero LLMs.** Pure TypeScript AST, `trace.zip` extraction, and `git diff` correlation.
- **Zero cost on green runs.** Drop-in Playwright reporter (`@healgate/reporter`, `fflate`-only, zero native deps) that fast-paths passing tests.
- **Read-only & comment-only in v1.** Posts one upserted PR triage comment (`contents: read`, `pull-requests: write`) — never edits your test files behind your back.
- **Built-in secret redaction.** Scrubs `Authorization`, cookies, JWTs, API keys, DB URLs, and password inputs before writing `.gatekeeper/` JSONL and again before PR comments.

---

## Local AI QA Studio (Zero-Token Runs)

Want to create, visually edit, and run Playwright tests across **both local repos and live websites** — without paying LLM tokens on every test run?

```bash
# Option A: Test any live website URL immediately (no repo setup needed)
npx healgate studio --url https://staging.your-app.com

# Option B: Set up a local repository (Next.js / Vite / SvelteKit / Nuxt / Astro)
npx healgate init
npx healgate studio                                 # Local dashboard at http://localhost:4100 (127.0.0.1 only)

# Or drive everything from the CLI:
npx healgate create "Open home page, click Create Project, and verify the dashboard loads"
npx healgate run                                    # Always $0 tokens — plain Playwright + healgate triage
npx healgate rewrite home "Also assert the URL"     # Explicit BYOK AI edit with diff preview + rollback
```

- **One-time BYOK AI (`@healgate/studio`):** Bring your own **OpenAI, Anthropic Claude, Google Gemini, or DeepSeek** key (stored locally in `~/.healgate/.env.local` or per-project `.healgate/.env.local` with `0600` permissions — never echoed raw). AI explores your live app via ARIA snapshots, rejects 404 routes automatically, and compiles standard `tests/*.spec.ts` files.
- **Visual Flow Editor + $0 manual edits:** Inspect and edit flows visually (add, reorder, edit, or delete steps with inline validation) or switch to the **Code** tab to edit raw Playwright TypeScript — all recompiled locally at **$0 tokens**.
- **Multi-project & website switcher:** Manage local repositories and remote website URLs (`~/.healgate/workspaces/` with one shared Playwright install) from one sidebar switcher, with Light / Dark / System themes.
- **$0 tokens forever on runs:** `healgate run` and CI execute plain Playwright with **zero LLM calls**, protected by the deterministic Pre-Heal Gate (`APP_ERROR` blocked; diff-proven `UI_DRIFT` offers a 1-click $0 fix with atomic rollback).
- **Zero bloat in CI:** `healgate triage`, `@healgate/reporter` (`fflate`-only), and `ProMehedi/healgate@v0` remain 100% zero-LLM — `@healgate/studio` is only loaded when you invoke `init`, `studio`, `create`, `run`, or `rewrite`.

---

## Try the offline demo (no setup)

```bash
npx healgate demo
```

Replays 4 bundled golden Playwright `v10` traces through the real extractor, secret redactor, and verdict engine (`~35 ms` offline — **no API key, no Chromium download, zero files modified**):

```text
[DEMO: replaying recorded golden traces — no API key, no browser, no edits to your repo]

Scene 1 — Silent App Error Blocked (GraphQL HTTP 200 errors[])
  [APP_ERROR] · Pre-Heal Gate: BLOCKED
  Evidence: network[2]
  • HTTP status was 200 OK on POST http://127.0.0.1:4311/graphql (fools status-code checks).
  • Redacted headers (6 redactions): Authorization: [REDACTED:authorization], Set-Cookie: [REDACTED:set-cookie]
  • Redacted body: {"data":null,"errors":[{"message":"Inventory lock failed","extensions":{"code":"CONFLICT"}}]}
  Also caught: [APP_ERROR] Next.js Server Action RSC Flight (text/x-component stored as .htc)

Scene 2 — Error Boundary DOM Collapse Blocked (heuristic)
  [APP_ERROR] · Pre-Heal Gate: BLOCKED
  Evidence: console[0], errorBoundary:1.00
  • HTTP 5xx: 0 · Uncaught pageerror: 0
  • Frame-snapshot DOM collapse: 16 -> 11 nodes (-31%) with fallback UI ("Something went wrong" + clickable "Retry").

Scene 3 — Diff-Proven UI Drift Identified ("Submit" -> "Create Project")
  [UI_DRIFT] · Pre-Heal Gate: SAFE TO HEAL
  Evidence: diff:src/components/Button.tsx:14, dom:aria-yaml:button:Create Project
  • App-origin network, console, pageerror, and Error Boundary checks: clean (0 errors).
  • PR diff match (EXACT_RENAME): "Submit" -> "Create Project" at src/components/Button.tsx:14.
  Suggested 1-line locator update (read-only, tests/checkout.spec.ts:23):
    - await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });
    + await page.getByRole('button', { name: 'Create Project' }).click({ timeout: 1500 });
```

---

## 30-second drop-in setup

Requirements: **Node.js `>= 20`**, **Playwright `>= 1.57.0`** (trace format `v8–v10`), and `trace: 'retain-on-failure'`.

### 1. Install the tiny Playwright reporter (`fflate`-only)

```bash
npm install -D @healgate/reporter
```

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { trace: 'retain-on-failure' },
  reporter: [['html'], ['@healgate/reporter']],
});
```

### 2. Run deterministic triage locally (or pipe `--json` to a coding agent)

```bash
npx healgate triage            # clustered verdicts + cited evidence; never edits files
npx healgate triage --explain  # stage-by-stage decision tree
npx healgate triage --json     # machine-readable gate output for CI or AI coding agents
```

### 3. Add the comment-only GitHub Action (`node24`)

```yaml
# .github/workflows/e2e.yml
permissions:
  contents: read
  pull-requests: write

steps:
  - uses: actions/checkout@v6
    with:
      fetch-depth: 0 # required for git diff correlation

  - id: pw
    run: npx playwright test
    continue-on-error: true

  - if: steps.pw.outcome == 'failure' # NOT failure(): continue-on-error keeps job status green
    uses: ProMehedi/healgate@v0 # comment-only (upserts <!-- gatekeeper-report --> + step summary)

  - if: steps.pw.outcome == 'failure'
    run: exit 1 # preserve real CI failure status
```

Running Playwright across shards? See [packages/action/README.md](./packages/action/README.md) for **`ProMehedi/healgate/aggregate@v0`** (merges shard bundles into **one** upserted PR comment) and fork-PR security notes.

---

## How the Pre-Heal Gate Decides

| Verdict          | Deterministic Evidence Condition                                                                                                                                                        | Pre-Heal Gate                                                    |
| :--------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| `FLAKE`          | Failed then passed on Playwright retry or isolated re-run                                                                                                                               | **BLOCKED** — report as timing/env flake                         |
| `APP_ERROR`      | App-origin `5xx`, unexpected `401/403/404`, non-empty HTTP `200` GraphQL `errors[]`, RSC Flight error frame, `pageerror`, Error Boundary heuristic, `DELETED_ONLY` diff, or infra crash | **BLOCKED** — surface redacted error payload                     |
| `VALUE_MISMATCH` | Value assertion failed (`toHaveText`, `toHaveValue`, `toHaveURL`, `toHaveAttribute`) with clean signals                                                                                 | **BLOCKED** — show expected vs actual; never weaken assertions   |
| `UI_DRIFT`       | Locator failure + clean signals + diff-proven rename (`EXACT_RENAME` / `I18N_RENAME`) + DOM/ARIA snapshot confirms new target once with matching role                                   | **SAFE TO HEAL** — cite diff ref & read-only 1-line locator diff |
| `UNKNOWN`        | Missing/shallow diff, conditional gating, strict-mode violation, destructive→cancel swap, unrelated diff, or uncorroborated target                                                      | **BLOCKED** — fail closed with hypotheses; human review required |

---

## Measured Evidence & Benchmarks

Full reproducible reports: [docs/triage-eval-findings.md](./docs/triage-eval-findings.md), [docs/corpus-findings.md](./docs/corpus-findings.md), [docs/spike-findings.md](./docs/spike-findings.md), and [docs/launch-spec.md](./docs/launch-spec.md).

### Triage classifier accuracy _(real-app evaluation)_

Evaluated on `evals/triage-corpus/` (`n = 42` Playwright failure runs recorded live via `@healgate/reporter` across `6` distinct MIT-licensed OSS apps — React, Vue 3, SvelteKit, Next.js App Router, Bootstrap/HTML; `7` cases per repo, `16.7%` max repo share; single annotator; controlled real-app reproductions, not organic production CI dumps — see [docs/triage-eval-findings.md](./docs/triage-eval-findings.md) and [evals/triage-corpus/NOTICE.md](./evals/triage-corpus/NOTICE.md)):

| Dataset & Split                                                 |  `n` | Verdict Accuracy (95% Wilson CI)      | `UNKNOWN` Rate (95% CI)         | False-`UI_DRIFT` Rate (95% Upper Bound) |
| :-------------------------------------------------------------- | ---: | :------------------------------------ | :------------------------------ | :-------------------------------------- |
| **Frozen `held-out` (`evals/triage-corpus/`)**                  | `15` | **`14/15` = `93.3%`** (`70.2%–98.8%`) | `2/15` = `13.3%` (`3.7%–37.9%`) | **`0/11` = `0.0%`** (`≤ 23.8%`)         |
| `tuning` (`evals/triage-corpus/`)                               | `27` | `24/27` = `88.9%` (`71.9%–96.1%`)     | `4/27` = `14.8%` (`5.9%–32.5%`) | `0/20` = `0.0%` (`≤ 13.9%`)             |
| Synthetic `evals/dev-set/` _(regression only, not a benchmark)_ | `20` | `20/20` regression gate + CJS smoke   | —                               | —                                       |

**Observed failure class:** Optional background app-origin XHR/fetch `404`s inside the failing window (e.g. TodoMVC's `GET /learn.json` sidebar probe when `learn.json` is absent) conservatively trigger `APP_ERROR` (`1/15` held-out, `3/27` tuning) rather than risking hidden API `404`s. Add known benign `404` paths to `ignoredEndpoints` in `gatekeeper.config.{json,ts}`.

### Why v1 doesn't auto-edit your tests _(OSS drift study)_

Before writing a single line of auto-healing code, we mined `74` candidate commits across `13` permissive-licensed OSS Playwright repos (`47` valid drift cases; single-annotator; top 5 repos = `30/47` clustered — see [docs/corpus-findings.md](./docs/corpus-findings.md) and [evals/corpus/NOTICE.md](./evals/corpus/NOTICE.md)):

| Real-World Drift Pattern                                                                                                | `k / n`   |   Share |
| :---------------------------------------------------------------------------------------------------------------------- | :-------- | ------: |
| Clean 1:1 literal rename without extra locator options                                                                  | `2 / 47`  |  `4.3%` |
| Single-spec literal renames _(incl. 1 requiring `exact: true`)_                                                         | `3 / 47`  |  `6.4%` |
| All labeled literal/i18n renames _(incl. 1 in a 2-spec commit)_                                                         | `4 / 47`  |  `8.5%` |
| `DYNAMIC_OR_COMPONENT_PROP` _(incl. `4` single-spec ARIA role swaps, locator migrations, dynamic/interpolated strings)_ | `19 / 47` | `40.4%` |
| `MULTI_FILE_OR_POM` _(incl. `2` multi-spec ARIA role swaps)_                                                            | `17 / 47` | `36.2%` |
| `VALUE_ASSERTION_ONLY` (`toHaveText`, `toHaveValue`, `toHaveAttribute`)                                                 | `7 / 47`  | `14.9%` |

Narrow literal auto-patching only covers `4.3%–8.5%` of real drift commits (below our `10%` gate). So v1 ships **trustworthy deterministic triage** first — zero code-write permissions, zero fake "self-healing" magic.

---

## How this compares

| Approach                                        | Catches silent `200` GraphQL / RSC & Error Boundaries? | Needs LLM / API key? | Modifies test code in CI?  | Cost on green runs |
| :---------------------------------------------- | :----------------------------------------------------- | :------------------- | :------------------------- | :----------------- |
| **`healgate` (v1)**                             | **Yes** — deterministic `trace.zip` + `git diff` gate  | **No**               | **No** (comment-only gate) | **Zero**           |
| Playwright Healer / AI coding agents            | Relies on LLM judgment over raw logs/DOM               | Yes                  | Yes                        | Zero / on failure  |
| DIY LLM CI action (feeding error text to model) | Misses `trace.zip` HTTP `200` bodies & DOM collapse    | Yes                  | Optional                   | Zero / on failure  |
| Runtime self-healing selector libraries         | **No** — falls back silently to wrong controls         | Varies               | Swaps selectors at runtime | Runtime overhead   |

`healgate` works great _in front of_ Claude Code, Cursor, Codex, or Playwright Healer: run `healgate triage --json` first, and only allow an agent (or human) to update a locator when the gate returns `UI_DRIFT`.

---

## When NOT to use healgate

- **Expecting automatic PRs that rewrite broken tests in v1:** v1 is a **triage & pre-heal gate** (`comment`-only Action, never edits files).
- **Separate-repo E2E suites** running against staging with no app `git diff` — `healgate` still catches `APP_ERROR` / `FLAKE` / `VALUE_MISMATCH` from `trace.zip`, but clean locator timeouts without a diff conservatively return `UNKNOWN`.
- **Dynamic / runtime-interpolated UI labels** or **Page Object Model indirection** where the failing literal is absent from the PR diff — these fail closed to `UNKNOWN`.
- **Playwright `< 1.57.0`** or suites with `trace: 'off'` (v1 requires trace format `v8–v10`).

---

## Help break the classifier

Found a real Playwright failure that tricked `healgate` (especially a false `UI_DRIFT` on a real app bug, or a noisy benign endpoint)?

- Open a **[Submit a failure that tricked healgate](https://github.com/ProMehedi/healgate/issues/new?template=tricky-failure.yml)** issue with redacted `npx healgate triage --explain` output.
- Frozen `held-out` splits are never edited retroactively; community cases feed future benchmark splits. See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md).

---

## Roadmap (v1.1+)

- **`healgate guard` (`packages/ast-guard`):** deterministic TypeScript AST anti-cheat gate for AI-edited Playwright diffs (blocks `waitForTimeout`, `force: true`, deleted/softened assertions, `.first()`, and destructive swaps).
- **Evidence-gated `healgate fix`:** allowlist-validated literal & single-hop POM/ARIA locator updates with live verification and atomic rollback, gated on an expanded multi-repo benchmark.

---

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
