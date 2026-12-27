# healgate

[![CI](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml/badge.svg)](https://github.com/ProMehedi/healgate/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](./package.json)
[![Playwright >=1.57](https://img.shields.io/badge/playwright-%3E%3D1.57.0-45ba4b.svg)](./docs/spike-findings.md)

> **Status:** Pre-publish release candidate (v1 triage-only complete & verified via unit, security, eval, and `npm pack` smoke checks — awaiting npm publish & live `@v1` Action tag).

A drop-in Playwright reporter and post-failure **evidence gate** that tells humans and coding agents **why** a test failed—separating `APP_ERROR`, `VALUE_MISMATCH`, `FLAKE`, `UI_DRIFT`, and `UNKNOWN` from redacted `trace.zip` and `git diff` evidence—so silent backend bugs are never masked as "UI drift."

- **Triage & pre-heal gate first (v1):** Deterministic verdicts with cited evidence IDs and comment-only PR triage reports. Zero LLM required.
- **Zero tokens on normal runs:** Never replaces your Playwright runner.
- **Zero native dependencies:** `@healgate/reporter` depends strictly on `fflate`; local state is plain JSONL in `.gatekeeper/`.
- **Requirements:** Node.js `>= 20`, Playwright `>= 1.57.0` (trace format `v8–v10`), `trace: 'retain-on-failure'`.

_(Why is v1 triage-only instead of auto-healing? Our Phase 0 mining study across 13 OSS Playwright repos found that narrow single-spec literal renames account for only `4.3%–8.5%` of real drift commits—below our `10%` gate—so v1 focuses on trustworthy triage first, with evidence-gated auto-fix deferred to v1.1.)_

---

## Try the offline demo (`< 5 s`)

```bash
npx healgate demo
```

Replays 4 bundled golden Playwright `v10` traces locally through the real extractor, secret redactor, and verdict engine (`~340 ms` cold start, no API key, no browser download, zero files modified):

1. **Silent HTTP `200 OK` GraphQL `errors[]`** (+ Next.js RSC Flight `text/x-component` `.htc` companion) → **`[APP_ERROR]` · Pre-Heal Gate: BLOCKED** (with redacted `Authorization` and `Set-Cookie` headers).
2. **React Error Boundary DOM collapse** (`16 -> 11` nodes, `"Something went wrong"`, clickable `"Retry"`, zero `5xx`, zero `pageerror`) → **`[APP_ERROR]` (heuristic) · Pre-Heal Gate: BLOCKED**.
3. **Diff-proven UI rename** (`"Submit"` → `"Create Project"` at `src/components/Button.tsx:14` + unique ARIA match) → **`[UI_DRIFT]` · Pre-Heal Gate: SAFE TO HEAL** (read-only 1-line suggested locator update).

---

## Drop-in setup

### 1. Add the Playwright reporter

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { trace: 'retain-on-failure' },
  reporter: [['html'], ['@healgate/reporter']],
});
```

### 2. Run deterministic triage locally

```bash
npx healgate triage            # clustered verdicts + cited evidence; never edits files
npx healgate triage --explain  # stage-by-stage decision tree
npx healgate triage --json     # machine-readable report for CI or coding agents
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
    uses: ProMehedi/healgate@v1 # comment-only v1 (upserts <!-- gatekeeper-report --> + step summary)

  - if: steps.pw.outcome == 'failure'
    run: exit 1 # preserve real CI failure status
```

Need multi-shard Playwright aggregation into **one** grouped PR comment? See [packages/action/README.md](./packages/action/README.md) for the `ProMehedi/healgate/aggregate@v1` workflow and security notes (never use `pull_request_target` with secrets on fork PRs).

---

## Verdicts

| Verdict          | Evidence Condition                                                                                                                                                                      | Pre-Heal Gate                                                     |
| :--------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------- |
| `FLAKE`          | Failed then passed on Playwright retry or isolated re-run                                                                                                                               | **Block heal** — report as timing/env flake                       |
| `APP_ERROR`      | App-origin `5xx`, unexpected `401/403/404`, non-empty HTTP `200` GraphQL `errors[]`, RSC Flight error frame, `pageerror`, Error Boundary heuristic, `DELETED_ONLY` diff, or infra crash | **Block heal** — surface redacted error payload                   |
| `VALUE_MISMATCH` | Value assertion failed (`toHaveText`, `toHaveValue`, `toHaveURL`, `toHaveAttribute`) with clean signals                                                                                 | **Block heal** — show expected vs actual; never weaken assertions |
| `UI_DRIFT`       | Locator failure + clean signals + diff-proven rename (`EXACT_RENAME` / `I18N_RENAME`) + DOM/ARIA snapshot confirms new target once with matching role                                   | **Safe to heal** — show exact diff ref & candidate locator update |
| `UNKNOWN`        | Missing/shallow diff, conditional gating, strict-mode violation, unrelated diff, or uncorroborated target                                                                               | **Block heal** — hypotheses only, human review required           |

---

## Measured Evidence & Benchmarks

Full reports: [docs/spike-findings.md](./docs/spike-findings.md), [docs/corpus-findings.md](./docs/corpus-findings.md), [docs/triage-eval-findings.md](./docs/triage-eval-findings.md), and [docs/launch-spec.md](./docs/launch-spec.md).

### Triage classifier accuracy _(Phase 1 real-app evaluation)_

Evaluated on `evals/triage-corpus/` (`n = 42` Playwright failure runs recorded live via `@healgate/reporter` across `6` distinct MIT-licensed OSS apps — React, Vue 3, SvelteKit, Next.js App Router, Bootstrap/HTML; `7` cases per repo, `16.7%` max repo share; single annotator; controlled real-app reproductions, not organic production CI dumps — see [docs/triage-eval-findings.md](./docs/triage-eval-findings.md) and [evals/triage-corpus/NOTICE.md](./evals/triage-corpus/NOTICE.md)):

| Dataset & Split                                                 |  `n` | Verdict Accuracy (95% Wilson CI)      | `UNKNOWN` Rate (95% CI)         | False-`UI_DRIFT` Rate (95% Upper Bound) |
| :-------------------------------------------------------------- | ---: | :------------------------------------ | :------------------------------ | :-------------------------------------- |
| **Frozen `held-out` (`evals/triage-corpus/`)**                  | `15` | **`14/15` = `93.3%`** (`70.2%–98.8%`) | `2/15` = `13.3%` (`3.7%–37.9%`) | **`0/11` = `0.0%`** (`≤ 23.8%`)         |
| `tuning` (`evals/triage-corpus/`)                               | `27` | `24/27` = `88.9%` (`71.9%–96.1%`)     | `4/27` = `14.8%` (`5.9%–32.5%`) | `0/20` = `0.0%` (`≤ 13.9%`)             |
| Synthetic `evals/dev-set/` _(regression only, not a benchmark)_ | `20` | `20/20` regression gate + CJS smoke   | —                               | —                                       |

**Known failure class observed during evaluation:** Optional background app-origin XHR/fetch `404`s inside the failing window (e.g., TodoMVC's `GET /learn.json` sidebar probe when `learn.json` is absent) conservatively trigger `APP_ERROR` (`1/15` held-out, `3/27` tuning) rather than risking hidden API `404`s. Add known benign `404` paths to `ignoredEndpoints` in `gatekeeper.config.{json,ts}`.

### Why v1 is triage-only _(Phase 0 drift scope study)_

Mined from `74` candidate commits across `13` permissive-licensed OSS Playwright repos (`47` valid drift cases; single-annotator; top 5 repos = `30/47` clustered — see [docs/corpus-findings.md](./docs/corpus-findings.md) for caveats and [evals/corpus/NOTICE.md](./evals/corpus/NOTICE.md) for attribution):

| Drift Pattern                                                                                                           | `k / n`   |   Share |
| :---------------------------------------------------------------------------------------------------------------------- | :-------- | ------: |
| Clean 1:1 literal rename without extra locator options                                                                  | `2 / 47`  |  `4.3%` |
| Single-spec literal renames _(incl. 1 requiring `exact: true`)_                                                         | `3 / 47`  |  `6.4%` |
| All labeled literal/i18n renames _(incl. 1 in a 2-spec commit)_                                                         | `4 / 47`  |  `8.5%` |
| `DYNAMIC_OR_COMPONENT_PROP` _(incl. `4` single-spec ARIA role swaps, locator migrations, dynamic/interpolated strings)_ | `19 / 47` | `40.4%` |
| `MULTI_FILE_OR_POM` _(incl. `2` multi-spec ARIA role swaps)_                                                            | `17 / 47` | `36.2%` |
| `VALUE_ASSERTION_ONLY` (`toHaveText`, `toHaveValue`, `toHaveAttribute`)                                                 | `7 / 47`  | `14.9%` |

---

## How this compares

| Approach                                        | Blocks silent `200` GraphQL / RSC & Error Boundaries? | Needs LLM / API key? | Modifies test code in CI?  | Cost on green runs |
| :---------------------------------------------- | :---------------------------------------------------- | :------------------- | :------------------------- | :----------------- |
| **`healgate` (v1)**                             | **Yes** — deterministic `trace.zip` + `git diff` gate | **No**               | **No** (comment-only gate) | **Zero**           |
| Playwright Healer / AI coding agents            | Usually relies on LLM judgment over raw logs/DOM      | Yes                  | Yes                        | Zero / on failure  |
| DIY LLM CI action (feeding error text to model) | Misses `trace.zip` HTTP `200` bodies & DOM collapse   | Yes                  | Optional                   | Zero / on failure  |
| Runtime self-healing selector libraries         | **No** — falls back silently to wrong controls        | Varies               | Swaps selectors at runtime | Runtime overhead   |

`healgate` pairs well _in front of_ coding agents: run `healgate triage --json` first, and only allow an agent (or human) to update a locator when the gate emits `UI_DRIFT`.

---

## When NOT to use healgate

- **Expecting automatic PRs that rewrite broken tests in v1:** v1 is a **triage & pre-heal gate** (`comment`-only Action, never edits files). Automated patching (`healgate fix --pr` + AST guard) is deferred to v1.1 until real-world triage usage validates demand.
- **Separate-repo E2E suites** running against staging with no app `git diff` — `healgate` will still catch `APP_ERROR` / `FLAKE` / `VALUE_MISMATCH` from `trace.zip`, but clean locator timeouts without a diff will conservatively return `UNKNOWN`.
- **Dynamic / runtime-interpolated UI labels** or **Page Object Model indirection** where the failing literal does not appear in the PR diff — these fail closed to `UNKNOWN`.
- **Playwright `< 1.57.0`** or suites with `trace: 'off'` (v1 requires trace format `v8–v10`).

---

## Help break the classifier

Found a real Playwright failure that tricked `healgate` (especially a false `UI_DRIFT` on a real app bug, or a noisy benign endpoint)?

- Open a **[Submit a failure that tricked healgate](https://github.com/ProMehedi/healgate/issues/new?template=tricky-failure.yml)** issue with redacted `npx healgate triage --explain` output.
- Frozen `held-out` benchmark splits are never edited retroactively; community cases feed future benchmark splits. See [CONTRIBUTING.md](./CONTRIBUTING.md) and [CHANGELOG.md](./CHANGELOG.md).

---

## Roadmap (v1.1 / Stretch)

- Evidence-gated `healgate fix` + allowlist-first TypeScript `ast-guard` + live verification (plus optional diff-proven ARIA role swaps, single-hop POM resolution, and expected-value literal suggestions, gated on an expanded multi-repo benchmark).

---

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
