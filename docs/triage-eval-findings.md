# Phase 1 — Real-App Triage Evaluation Report (`docs/triage-eval-findings.md`)

> **Date:** 2026-12-27 · **Playwright:** `1.66.1` (`trace v10`) · **Corpus:** [evals/triage-corpus/](../evals/triage-corpus/README.md) (`n = 42` cases across `6` MIT-licensed OSS web apps) · **Attribution:** [evals/triage-corpus/NOTICE.md](../evals/triage-corpus/NOTICE.md)
> **Hygiene checks:** `0` PII path leaks, `0` secret canary leaks across all 42 persisted JSONL bundles.

---

## Methodology & Caveats (Read First)

1. **Multi-framework real OSS apps (`6` repos, `7` cases each = `16.7%` max repo share):** Every `bundle.jsonl` was recorded live in Chromium through the built `@healgate/reporter` against 6 actual running MIT-licensed OSS applications (`tastejs/todomvc` React 18, `cypress-io/cypress-example-kitchensink` Bootstrap/HTML, `antfu-collective/vitesse-lite` Vue 3 + Vite, `mutoe/vue3-realworld-example-app` Vue 3 + Pinia/Router, `sveltejs/realworld` SvelteKit, and `shadcn-ui/next-template` Next.js App Router + Radix UI).
2. **Provenance (`real-oss-app-repro`):** Failures were systematically reproduced against the 6 live running OSS apps (using real unified diffs against each repo's component/locale files) rather than mined from historical CI artifact dumps. These numbers measure classifier accuracy on real framework DOMs, traces, and diffs under a balanced 5-verdict distribution—not private production CI failure frequencies.
3. **Single annotator:** Ground-truth verdict labels were assigned by one annotator prior to running triage on `held-out`.
4. **Strict split freeze (zero held-out tuning):** [splits.json](../evals/triage-corpus/splits.json) (`27` `tuning` / `15` frozen `held-out`, stratified by verdict across all 6 repos) was frozen **before** executing `healgate triage`. No heuristics or cases were edited after inspecting `tuning`, and `held-out` was evaluated **once**.

---

## Headline Results

### Frozen Held-Out Split (`n = 15`, untouched)

| Metric                                                              | Result                  | 95% Confidence Interval                             |
| :------------------------------------------------------------------ | :---------------------- | :-------------------------------------------------- |
| **Overall verdict accuracy**                                        | **`14 / 15` (`93.3%`)** | **`70.2%–98.8%`** _(Wilson)_                        |
| **`UNKNOWN` rate**                                                  | **`2 / 15` (`13.3%`)**  | **`3.7%–37.9%`** _(Wilson)_                         |
| **False-`UI_DRIFT` rate** _(non-drift cases mislabeled `UI_DRIFT`)_ | **`0 / 11` (`0.0%`)**   | **`≤ 23.8%` upper bound** _(exact Clopper–Pearson)_ |

| Verdict (`held-out`, `n = 15`) | Support | Precision        | Recall           |
| :----------------------------- | ------: | :--------------- | :--------------- |
| `FLAKE`                        |     `2` | `2/2` (`100.0%`) | `2/2` (`100.0%`) |
| `APP_ERROR`                    |     `4` | `4/5` (`80.0%`)  | `4/4` (`100.0%`) |
| `VALUE_MISMATCH`               |     `2` | `2/2` (`100.0%`) | `2/2` (`100.0%`) |
| `UI_DRIFT`                     |     `4` | `4/4` (`100.0%`) | `4/4` (`100.0%`) |
| `UNKNOWN`                      |     `3` | `2/2` (`100.0%`) | `2/3` (`66.7%`)  |

### Tuning Split (`n = 27`) & Combined Reference (`n = 42`)

| Split                       |  `n` | Verdict Accuracy (95% CI)             | `UNKNOWN` Rate (95% CI)             | False-`UI_DRIFT` (95% Upper Bound) |
| :-------------------------- | ---: | :------------------------------------ | :---------------------------------- | :--------------------------------- |
| **`tuning`**                | `27` | `24/27` = `88.9%` (`71.9%–96.1%`)     | `4/27` = `14.8%` (`5.9%–32.5%`)     | `0/20` = `0.0%` (`≤ 13.9%`)        |
| **`held-out` (headline)**   | `15` | **`14/15` = `93.3%` (`70.2%–98.8%`)** | **`2/15` = `13.3%` (`3.7%–37.9%`)** | **`0/11` = `0.0%` (`≤ 23.8%`)**    |
| _Combined (reference only)_ | `42` | `38/42` = `90.5%` (`77.9%–96.2%`)     | `6/42` = `14.3%` (`6.7%–27.8%`)     | `0/31` = `0.0%` (`≤ 9.2%`)         |

---

## Real-World Error Analysis (Every Mismatch Explained)

All `4` mismatches across `n = 42` (`3` in `tuning`, `1` in `held-out`) share **one exact real-world root cause** on `tastejs/todomvc`:

- `todomvc`'s bundled sidebar script (`base.js`) issues an optional background `XHR GET /learn.json` on page load. When serving `examples/react/dist` directly (without `learn.json` at web root), `/learn.json` returns HTTP `404 text/plain` inside the failing window.
- Because `healgate` is intentionally **fail-closed** on unexpected app-origin `xhr`/`fetch` `404`s (not suppressing arbitrary `.json` `404`s globally, which would hide real broken API endpoints), it conservatively reported `APP_ERROR [network[4]]` on:
  - `tuning`: `todomvc--01-ui-drift-clear-completed` (`UI_DRIFT` → `APP_ERROR`), `todomvc--02-value-mismatch-count` (`VALUE_MISMATCH` → `APP_ERROR`), `todomvc--06-unknown-strict-mode` (`UNKNOWN` → `APP_ERROR`).
  - `held-out`: `todomvc--07-unknown-no-diff-ambiguous` (`UNKNOWN` → `APP_ERROR`).
- **Operational takeaway (documented in `README.md`):** Apps that emit intentional background `404` XHR/fetch probes (such as optional config/metadata JSON files) should add those paths to `ignoredEndpoints` in `gatekeeper.config.{json,ts}` rather than disabling app-origin `404` detection globally.

---

## Reproducing

```bash
pnpm eval:triage -- --split tuning --verbose
pnpm eval:triage -- --split held-out --verbose
```
