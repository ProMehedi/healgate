<div align="center">

# healgate

**Deterministic Pre-Heal Evidence Gate + local-first Visual Studio for Playwright — block fake self-healing on real app bugs, compile flows once with BYOK AI, and run standard specs forever at $0 tokens.**

[![CI](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml/badge.svg)](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml)
[![npm healgate](https://img.shields.io/npm/v/healgate?label=healgate)](https://www.npmjs.com/package/healgate)
[![npm @healgate/reporter](https://img.shields.io/npm/v/%40healgate%2Freporter?label=%40healgate%2Freporter)](https://www.npmjs.com/package/@healgate/reporter)
[![npm @healgate/studio](https://img.shields.io/npm/v/%40healgate%2Fstudio?label=%40healgate%2Fstudio)](https://www.npmjs.com/package/@healgate/studio)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node >=20 (Studio >=22)](https://img.shields.io/badge/node-%3E%3D20%20(Studio%20%3E%3D22)-brightgreen.svg)](./package.json)
[![Playwright >=1.57](https://img.shields.io/badge/playwright-%3E%3D1.57.0-45ba4b.svg)](./docs/spike-findings.md)

[35ms offline demo](#quickstart) · [Visual Flow Editor](#create-once-with-ai--edit-visually-at-0) · [Pre-Heal Gate](#0-runs-protected-by-the-pre-heal-gate) · [Headless / CI-Only Setup](#headless--ci-only-setup-without-studio) · [Benchmarks](#measured-evidence--benchmarks)

</div>

<br />

https://github.com/user-attachments/assets/7429b7b1-653a-4a21-86d5-d69b1f819dcb

---

## Why healgate?

Most AI QA tools charge you tokens on **every test run** — and when a test breaks, naive "self-healing" agents look at a crashed page and **silently rewrite your test to pass, hiding a real bug**.

**`healgate`** fixes both:

1. **Create once with BYOK AI:** Bring your own **OpenAI, Anthropic Claude, Google Gemini, or DeepSeek** key. AI explores your live app via ARIA snapshots and compiles standard, readable Playwright `tests/*.spec.ts` files.
2. **Edit visually or in code at $0:** Adjust steps inline in the **Visual Flow Editor** or edit raw TypeScript — no LLM calls required.
3. **Run forever at $0 tokens:** Every test run executes plain Playwright locally or in CI with **zero LLM calls** and **zero vendor lock-in**.
4. **Never mask a real bug:** When a run fails, the deterministic **Pre-Heal Gate** inspects redacted `trace.zip` artifacts and `git diff` to separate **`APP_ERROR`** (blocked) from diff-proven **`UI_DRIFT`** (1-click `$0` fix with atomic rollback).

---

## Quickstart

Requirements: **Node.js `>= 20`** for CLI/CI triage (`>= 22` for Studio).

### 1. Verify the Pre-Heal Gate offline in 35ms (zero setup)

Replays 4 bundled golden Playwright `v10` traces through the real extractor, secret redactor, and verdict engine — **no API key, no Chromium download, zero files modified**:

```bash
npx healgate demo
```

```text
Scene 1 — Silent App Error Blocked (GraphQL HTTP 200 errors[])
  [APP_ERROR] · Pre-Heal Gate: BLOCKED · Evidence: network[2]
  • HTTP status was 200 OK on POST http://127.0.0.1:4311/graphql (fools status-code checks).
  • Redacted body: {"data":null,"errors":[{"message":"Inventory lock failed","extensions":{"code":"CONFLICT"}}]}

Scene 2 — Error Boundary DOM Collapse Blocked (heuristic)
  [APP_ERROR] · Pre-Heal Gate: BLOCKED · Evidence: console[0], errorBoundary:1.00
  • HTTP 5xx: 0 · Uncaught pageerror: 0 · DOM collapse: 16 -> 11 nodes (-31%) with fallback "Retry".

Scene 3 — Diff-Proven UI Drift Identified ("Submit" -> "Create Project")
  [UI_DRIFT] · Pre-Heal Gate: SAFE TO HEAL · Evidence: diff:src/components/Button.tsx:14
  - await page.getByRole('button', { name: 'Submit' }).click({ timeout: 1500 });
  + await page.getByRole('button', { name: 'Create Project' }).click({ timeout: 1500 });
```

### 2. Launch Studio inside a local repo (full diff-proven `UI_DRIFT` healing)

Auto-detects Next.js, Vite, SvelteKit, Nuxt, or Astro, wires `@playwright/test` + `@healgate/reporter`, and keeps standard `tests/*.spec.ts` files right in your git repository:

```bash
npx healgate init
npx healgate studio
```

### 3. Or test any live website URL (no repo required)

Point Studio at any staging, preview, or production URL. It bootstraps one shared Playwright + Chromium runtime under `~/.healgate/workspaces/` on first use (instant for every site after):

```bash
npx healgate studio --url https://staging.your-app.com
```

Studio opens locally at **`http://localhost:4100`** (bound strictly to `127.0.0.1` — your API keys and files never leave your machine).

- **Add your BYOK key once** in **Settings** (saved to `~/.healgate/.env.local` with `0600` permissions and shared across all projects, or scoped per-project).
- **Switch projects anytime** from the top-left **Project Switcher** — manage multiple local repositories and live websites in one dashboard with **Light / Dark / System** themes.

---

## Create once with AI — edit visually at $0

Open **Flow builder**, describe what you want to verify in plain English, and watch Chromium explore your live app via ARIA snapshots. Only actions that actually succeed against the live DOM are compiled (HTTP `4xx/5xx` routes and zero-assertion flows are rejected automatically).

Once compiled, every flow lives as a standard `tests/<slug>.spec.ts` file with a **Visual Flow | Code** editor:

<img src="./docs/assets/studio-flow-builder.png" alt="healgate Studio Visual Flow Editor — inspect and edit Playwright steps inline or switch to Code at $0 tokens" width="920" />

- **Inline step editing at $0:** Expand any step to edit its ARIA role, accessible name, route, or assertion; reorder or add steps and click **Save ($0)** to recompile deterministically.
- **Direct code editing at $0 (never clobbers custom TS):** Switch to the **Code** tab to edit the Playwright TypeScript file directly, or use **Edit with AI** for an explicit diff preview + live verification with byte-exact rollback. Hand-edited specs (or specs using custom helpers, `test.describe`, loops, or Page Objects) switch automatically to **Code-only mode** so Visual Flow never overwrites custom TypeScript.
- **Zero lock-in:** Your tests are plain `@playwright/test` specs — run them with `npx playwright test`, `npx healgate run`, or any CI runner.

---

## $0 runs, protected by the Pre-Heal Gate

Clicking **Run ($0)** (or running `npx healgate run`) executes plain Playwright with **zero tokens**. When a test fails, `healgate` automatically triages the `trace.zip` artifact and your PR's `git diff` to explain _why_ it failed before anyone heals a locator:

<img src="./docs/assets/studio-triage.png" alt="healgate Studio Runs & Triage Inspector — APP_ERROR Pre-Heal Gate blocking AI rewrite with cited network evidence and Playwright logs" width="920" />

- **Real app bugs are blocked (`APP_ERROR`):** Catches HTTP `5xx`, unexpected `401/403/404`, silent HTTP **`200 OK` GraphQL `errors[]`**, Next.js Server Action RSC Flight crashes (`text/x-component`), uncaught `pageerror`, and React Error Boundary DOM collapses (even when a clickable `Retry` button is on screen).
- **Legitimate UI renames are proven (`UI_DRIFT`):** When app signals are spotless _and_ your `git diff` + ARIA snapshot prove a rename (e.g. `Submit` → `Create Project`), Studio offers a **1-click $0 deterministic fix** verified live with Playwright and rolled back byte-for-byte if verification fails.
- **Built-in secret redaction:** Scrubs `Authorization`, cookies, JWTs, API keys, DB URLs, and password fields before writing `.gatekeeper/` JSONL (stored by the internal `@healgate/gatekeeper` engine) or PR comments.

---

## Sign in once — test authenticated routes (zero credentials to AI)

Need to test dashboards, settings, or checkout flows behind login, OAuth, 2FA, or passkeys?

- **In Studio:** Open **Settings → Auth Session** (or click **Session** in the sidebar), click **Capture login**, sign in once inside the headed Chromium window, and click **Save session**.
- **From CLI:** Run `npx healgate auth login --path /login`, sign in inside Chromium, and press Enter.
- **Zero credentials to LLMs:** Your Playwright `storageState` is saved locally at `.healgate/auth/default.json` (`0600`, auto-gitignored) with third-party OAuth/SSO cookies filtered out. Flow Builder and `$0` Playwright runs reuse it automatically — and toggling **Use saved session** off (or passing `--no-auth`) compiles standard `test.use({ storageState: { cookies: [], origins: [] } })` for logged-out flows.

---

## CLI reference

Everything in Studio also works straight from the terminal:

```bash
npx healgate studio --url https://your-site.com   # Launch Studio for any live website
npx healgate init                                 # Auto-configure Playwright + @healgate/reporter in a repo
npx healgate studio                               # Launch Studio for the current repo (127.0.0.1:4100)
npx healgate auth login --path /login             # Sign in once in Chromium -> .healgate/auth/default.json
npx healgate auth status                          # Inspect saved session metadata (zero secrets shown)
npx healgate create "Verify checkout flow"        # One-time BYOK AI exploration -> tests/*.spec.ts
npx healgate run                                  # Run all specs at $0 tokens + automatic triage (--no-auth supported)
npx healgate rewrite checkout "Also check total"  # Explicit BYOK rewrite with diff preview + rollback
npx healgate demo                                 # 35ms offline triage demo (no API key, no browser)
npx healgate triage --explain                     # Deterministic CI/local failure triage (zero LLM)
```

---

## Headless / CI-Only Setup (Without Studio)

Already have a Playwright suite and only want the **zero-LLM Pre-Heal Gate** in CI or in front of Claude Code / Cursor / Codex? `@healgate/reporter` (`fflate`-only, zero native deps) and `healgate triage` never install or load `@healgate/studio`.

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

### 2. Run deterministic triage locally or pipe `--json` to a coding agent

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

Running Playwright across shards? See [packages/action/README.md](./packages/action/README.md) for **`ProMehedi/healgate/aggregate@v0`** (merges shard bundles into **one** upserted PR comment) and fork-PR security notes. Never run the Action under `pull_request_target` with untrusted PR checkouts, since `gatekeeper.config.{ts,mjs,js}` executes repo code just like `playwright.config.ts`.

---

## How the Pre-Heal Gate decides

| Verdict          | Deterministic Evidence Condition                                                                                                                                                        | Pre-Heal Gate                                                    |
| :--------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| `FLAKE`          | Failed then passed on Playwright retry or isolated re-run                                                                                                                               | **BLOCKED** — report as timing/env flake                         |
| `APP_ERROR`      | App-origin `5xx`, unexpected `401/403/404`, non-empty HTTP `200` GraphQL `errors[]`, RSC Flight error frame, `pageerror`, Error Boundary heuristic, `DELETED_ONLY` diff, or infra crash | **BLOCKED** — surface redacted error payload                     |
| `VALUE_MISMATCH` | Value assertion failed (`toHaveText`, `toHaveValue`, `toHaveURL`, `toHaveAttribute`) with clean signals                                                                                 | **BLOCKED** — show expected vs actual; never weaken assertions   |
| `UI_DRIFT`       | Locator failure + clean signals + diff-proven rename (`EXACT_RENAME` / `I18N_RENAME`) + DOM/ARIA snapshot confirms new target once with matching role                                   | **SAFE TO HEAL** — cite diff ref & 1-line `$0` locator fix       |
| `UNKNOWN`        | Missing/shallow diff, URL-only workspace without repo diff, conditional gating, strict-mode violation, destructive→cancel swap, or uncorroborated target                                | **BLOCKED** — fail closed with hypotheses; human review required |

---

## How this compares

| Approach                                     | Visual Studio + plain `.spec.ts`?  | Cost on test runs                 | Catches silent `200` GraphQL / RSC & Error Boundaries? | Local-only privacy?         |
| :------------------------------------------- | :--------------------------------- | :-------------------------------- | :----------------------------------------------------- | :-------------------------- |
| **`healgate` + Studio**                      | **Yes** (Visual Flow + TS Code)    | **$0 forever**                    | **Yes** — deterministic `trace.zip` + `git diff` gate  | **Yes** (`127.0.0.1`, BYOK) |
| Playwright Test Agents (`healer`)            | No visual studio                   | $0 on green / LLM loop on failure | Relies on LLM judgment without a Pre-Heal Gate         | Local (BYOK / MCP)          |
| Cloud AI QA platforms (token-per-run agents) | Proprietary runner / cloud lock-in | Paid per run                      | Relies on LLM judgment over screenshots/DOM            | Cloud-hosted                |
| DIY coding agent (feeding error text to LLM) | No visual studio                   | Tokens per retry                  | Misses `trace.zip` HTTP `200` bodies & DOM collapse    | Varies                      |
| Runtime self-healing selector libraries      | No                                 | Runtime overhead                  | **No** — falls back silently to wrong controls         | Local                       |

> **Using Playwright Test Agents, Claude Code, Cursor, or Codex?** Run `npx healgate triage --json` in front of your agent so it only edits locators when the deterministic gate returns `UI_DRIFT`.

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

### OSS drift study: why CI auto-healing stays strictly evidence-gated _(47 real commits)_

Before writing any healing logic, we mined `74` candidate commits across `13` permissive-licensed OSS Playwright repos (`47` valid drift cases; single-annotator; top 5 repos = `30/47` clustered — see [docs/corpus-findings.md](./docs/corpus-findings.md) and [evals/corpus/NOTICE.md](./evals/corpus/NOTICE.md)):

| Real-World Drift Pattern                                                                                                | `k / n`   |   Share |
| :---------------------------------------------------------------------------------------------------------------------- | :-------- | ------: |
| Clean 1:1 literal rename without extra locator options                                                                  | `2 / 47`  |  `4.3%` |
| Single-spec literal renames _(incl. 1 requiring `exact: true`)_                                                         | `3 / 47`  |  `6.4%` |
| All labeled literal/i18n renames _(incl. 1 in a 2-spec commit)_                                                         | `4 / 47`  |  `8.5%` |
| `DYNAMIC_OR_COMPONENT_PROP` _(incl. `4` single-spec ARIA role swaps, locator migrations, dynamic/interpolated strings)_ | `19 / 47` | `40.4%` |
| `MULTI_FILE_OR_POM` _(incl. `2` multi-spec ARIA role swaps)_                                                            | `17 / 47` | `36.2%` |
| `VALUE_ASSERTION_ONLY` (`toHaveText`, `toHaveValue`, `toHaveAttribute`)                                                 | `7 / 47`  | `14.9%` |

Narrow literal auto-patching only covers `4.3%–8.5%` of real drift commits. That's why CI (`ProMehedi/healgate@v0`) stays strictly comment-only, and Studio only enables 1-click `$0` healing when `git diff` + DOM snapshot prove an exact rename.

---

## When NOT to use healgate

- **Expecting silent autonomous PR commits in CI:** The GitHub Action (`ProMehedi/healgate@v0`) is strictly comment-only and never pushes commits behind your back.
- **URL-only websites expecting git-diff `UI_DRIFT` healing:** Remote URL workspaces still get full `APP_ERROR` protection (HTTP 5xx, GraphQL 200 errors, RSC Flight, Error Boundaries), while diff-proven `UI_DRIFT` requires linking a local repository.
- **Playwright `< 1.57.0`** or suites with `trace: 'off'` (triage requires Playwright trace format `v8–v10`).

---

## Help break the classifier

Found a real Playwright failure that tricked `healgate` (especially a false `UI_DRIFT` on a real app bug, or a noisy benign endpoint)?

- Open a **[Submit a failure that tricked healgate](https://github.com/ProMehedi/healgate/issues/new?template=tricky-failure.yml)** issue with redacted `npx healgate triage --explain` output.
- Frozen `held-out` splits are never edited retroactively; community cases feed future benchmark splits. See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md).

---

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
