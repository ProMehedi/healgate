# healgate

> **Status:** Pre-release (Phase 1 triage vertical slice built & measured — packages are not published to npm yet).

A drop-in Playwright reporter and post-failure **evidence gate** that tells humans and coding agents **why** a test failed—separating `APP_ERROR`, `VALUE_MISMATCH`, `FLAKE`, `UI_DRIFT`, and `UNKNOWN` from redacted `trace.zip` and `git diff` evidence—so silent backend bugs are never masked as "UI drift."

- **Triage & pre-heal gate first (v1):** Deterministic verdicts with cited evidence IDs and copy-paste PR triage comments. No LLM required.
- **Zero tokens on normal runs:** Never replaces your Playwright runner.
- **Zero native dependencies:** `@healgate/reporter` depends only on `fflate`; local state is plain JSONL in `.gatekeeper/`.
- **Requirements:** Node.js `>= 20`, Playwright `>= 1.57.0` (trace format `v8–v10`), `trace: 'retain-on-failure'`.

_(Why is v1 triage-only instead of auto-healing? Our Phase 0 mining study across 13 OSS Playwright repos found that narrow single-spec literal renames account for only `4.3%–8.5%` of real drift commits—below our `10%` gate—so v1 focuses on trustworthy triage first, with evidence-gated auto-fix deferred to v1.1.)_

---

## Try the offline demo _(available in Phase 3)_

```bash
npx healgate demo
```

Replays recorded golden traces locally—no API key, no browser download, no repo setup.

---

## Drop-in setup _(available in Phase 1–3)_

```ts
// playwright.config.ts
export default defineConfig({
  use: { trace: 'retain-on-failure' },
  reporter: [['html'], ['@healgate/reporter']],
});
```

```bash
npx healgate triage            # deterministic verdicts + cited evidence; never edits files
npx healgate triage --explain  # signal-by-signal decision tree
```

```yaml
# .github/workflows/e2e.yml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 } # required for git diff correlation
- id: pw
  run: npx playwright test
  continue-on-error: true
- if: steps.pw.outcome == 'failure' # NOT failure(): continue-on-error keeps job status green
  uses: ProMehedi/healgate@v1 # comment-only by default (contents: read, pull-requests: write)
```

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

## Measured Evidence & Planned Benchmarks

Full reports: [docs/spike-findings.md](./docs/spike-findings.md), [docs/corpus-findings.md](./docs/corpus-findings.md), and [docs/triage-eval-findings.md](./docs/triage-eval-findings.md).

### Why v1 is triage-only _(Phase 0 scope-sizing study)_

Mined from `74` candidate commits across `13` permissive-licensed OSS Playwright repos (`47` valid drift cases; single-annotator; top 5 repos = `30/47` clustered — see [docs/corpus-findings.md](./docs/corpus-findings.md) for caveats and [evals/corpus/NOTICE.md](./evals/corpus/NOTICE.md) for attribution):

| Drift Pattern                                                                                                           | `k / n`   |   Share |
| :---------------------------------------------------------------------------------------------------------------------- | :-------- | ------: |
| Clean 1:1 literal rename without extra locator options                                                                  | `2 / 47`  |  `4.3%` |
| Single-spec literal renames _(incl. 1 requiring `exact: true`)_                                                         | `3 / 47`  |  `6.4%` |
| All labeled literal/i18n renames _(incl. 1 in a 2-spec commit)_                                                         | `4 / 47`  |  `8.5%` |
| `DYNAMIC_OR_COMPONENT_PROP` _(incl. `4` single-spec ARIA role swaps, locator migrations, dynamic/interpolated strings)_ | `19 / 47` | `40.4%` |
| `MULTI_FILE_OR_POM` _(incl. `2` multi-spec ARIA role swaps)_                                                            | `17 / 47` | `36.2%` |
| `VALUE_ASSERTION_ONLY` (`toHaveText`, `toHaveValue`, `toHaveAttribute`)                                                 | `7 / 47`  | `14.9%` |

### Triage classifier accuracy _(Phase 1 real-app evaluation)_

Evaluated on `evals/triage-corpus/` (`n = 42` Playwright failure runs recorded live via `@healgate/reporter` across `6` distinct MIT-licensed OSS apps — React, Vue 3, SvelteKit, Next.js App Router, Bootstrap/HTML; `7` cases per repo, `16.7%` max repo share; single annotator; controlled real-app reproductions, not organic production CI dumps — see [docs/triage-eval-findings.md](./docs/triage-eval-findings.md) and [evals/triage-corpus/NOTICE.md](./evals/triage-corpus/NOTICE.md)):

| Dataset & Split                                                 |  `n` | Verdict Accuracy (95% Wilson CI)      | `UNKNOWN` Rate (95% CI)         | False-`UI_DRIFT` Rate (95% Upper Bound) |
| :-------------------------------------------------------------- | ---: | :------------------------------------ | :------------------------------ | :-------------------------------------- |
| **Frozen `held-out` (`evals/triage-corpus/`)**                  | `15` | **`14/15` = `93.3%`** (`70.2%–98.8%`) | `2/15` = `13.3%` (`3.7%–37.9%`) | **`0/11` = `0.0%`** (`≤ 23.8%`)         |
| `tuning` (`evals/triage-corpus/`)                               | `27` | `24/27` = `88.9%` (`71.9%–96.1%`)     | `4/27` = `14.8%` (`5.9%–32.5%`) | `0/20` = `0.0%` (`≤ 13.9%`)             |
| Synthetic `evals/dev-set/` _(regression only, not a benchmark)_ | `20` | `20/20` regression gate + CJS smoke   | —                               | —                                       |

**Known failure class observed during evaluation:** Optional background app-origin XHR/fetch `404`s inside the failing window (e.g., TodoMVC's `GET /learn.json` sidebar probe when `learn.json` is absent) conservatively trigger `APP_ERROR` (`1/15` held-out, `3/27` tuning) rather than risking hidden API `404`s. Add known benign `404` paths to `ignoredEndpoints` in `gatekeeper.config.{json,ts}`.

---

## When NOT to use healgate

- **Expecting automatic PRs that rewrite broken tests in v1:** v1 is a **triage & pre-heal gate** (`comment`-only Action, never edits files). Automated patching (`healgate fix --pr` + AST guard) is deferred to v1.1 until real-world triage usage validates demand.
- **Separate-repo E2E suites** running against staging with no app `git diff` — `healgate` will still catch `APP_ERROR` / `FLAKE` / `VALUE_MISMATCH` from `trace.zip`, but clean locator timeouts without a diff will conservatively return `UNKNOWN`.
- **Playwright `< 1.57.0`** or suites with `trace: 'off'` (v1 requires trace format `v8–v10`).

---

## Roadmap (v1.1 / Stretch)

- Evidence-gated `healgate fix` + allowlist-first TypeScript `ast-guard` + live verification (plus optional diff-proven ARIA role swaps and expected-value literal suggestions, gated on an expanded multi-repo benchmark).

---

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
