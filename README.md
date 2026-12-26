# healgate

> **Status:** Pre-release (Phase 0 complete — packages are not published to npm yet).

A drop-in Playwright reporter and post-failure CLI that explains **why** a test failed from `trace.zip`, `error-context.md`, and `git diff`—separating `APP_ERROR`, `VALUE_MISMATCH`, `FLAKE`, `UI_DRIFT`, and `UNKNOWN` with cited evidence—and only proposes a single-literal locator patch when the diff *proves* a rename. Everything else is blocked.

- **Zero tokens on normal runs** — never replaces your Playwright runner.
- **Triage first, narrow auto-fix second** — deterministic verdicts first; no LLM required for v1.
- **Zero native dependencies** — reporter depends only on `fflate`; local state is plain JSONL in `.gatekeeper/`.
- **Requirements:** Node.js `>= 20`, Playwright `>= 1.57.0` (trace format `v8–v10`), `trace: 'retain-on-failure'`.

---

## Try the offline demo *(available in Phase 3)*

```bash
npx healgate demo
```

Replays recorded golden traces locally—no API key, no browser download, no repo setup.

---

## Drop-in setup *(available in Phase 1–3)*

```ts
// playwright.config.ts
export default defineConfig({
  use: { trace: 'retain-on-failure' },
  reporter: [['html'], ['@healgate/reporter']],
});
```

```bash
npx healgate triage   # verdicts + cited evidence; never edits files
npx healgate fix      # deterministic patches for proven UI_DRIFT; --pr opens a PR
```

```yaml
# .github/workflows/e2e.yml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }          # required for git diff correlation
- id: pw
  run: npx playwright test
  continue-on-error: true
- if: steps.pw.outcome == 'failure' # NOT failure(): continue-on-error keeps job status green
  uses: ProMehedi/healgate@v1
  with:
    mode: comment                   # comment (default) | fix-pr
```

---

## Verdicts

| Verdict | Meaning | Automated action |
| :-- | :-- | :-- |
| `FLAKE` | Failed then passed on Playwright retry or isolated re-run | Report only |
| `APP_ERROR` | App-origin `5xx`, unexpected `401/403/404`, non-empty HTTP `200` GraphQL `errors[]`, RSC Flight error frame, `pageerror`, Error Boundary heuristic, `DELETED_ONLY` diff, or infra crash | **Block.** Comment with redacted evidence |
| `VALUE_MISMATCH` | Value assertion failed (`toHaveText`, `toHaveValue`, `toHaveURL`, etc.) with clean signals | **Block.** Show expected vs actual; never weaken |
| `UI_DRIFT` | Locator failure + clean signals + diff-proven rename (`EXACT_RENAME` / `I18N_RENAME`) + snapshot confirms new target once with matching role | **Allow** literal-swap patch → AST guard → live re-run |
| `UNKNOWN` | Missing/shallow diff, conditional gating, strict-mode violation, unrelated diff, or unverified target | **Block.** Hypotheses only |

---

## Measured Scope & Benchmarks

Every public number reports its `n`, split, and 95% confidence interval. Full methodology: [docs/corpus-findings.md](./docs/corpus-findings.md) and [docs/spike-findings.md](./docs/spike-findings.md).

### Real-world v1 auto-fix coverage *(measured in Phase 0)*

Mined from `74` candidate commits across `13` permissive-licensed OSS Playwright repos (`47` valid drift cases; `28` tuning / `19` frozen held-out in [evals/corpus/splits.json](./evals/corpus/splits.json)):

| Metric | `k / n` | Share | 95% Wilson CI |
| :-- | :-- | :-- | :-- |
| v1 literal locator renames (`LITERAL_RENAME` + `I18N_RENAME`, relaxed) | `5 / 47` | `10.6%` | `4.6% – 22.6%` |
| v1 single-spec exact 1:1 renames only (strict) | `3 / 47` | `6.4%` | `2.2% – 17.2%` |
| Out of scope: `DYNAMIC_OR_COMPONENT_PROP` (incl. role & strategy changes) | `18 / 47` | `38.3%` | — |
| Out of scope: `MULTI_FILE_OR_POM` | `17 / 47` | `36.2%` | — |
| Out of scope: `VALUE_ASSERTION_ONLY` *(v1.1 candidate)* | `7 / 47` | `14.9%` | — |

### Gatekeeper accuracy & safety *(placeholders — populated in Phase 2)*

| Dataset | Split | `n` | Precision / Rate | 95% CI |
| :-- | :-- | --: | :-- | :-- |
| Held-out drift corpus (fix precision / recall / `UNKNOWN`) | frozen `held-out` | *TBD (`19` cases)* | *TBD* | *TBD* |
| Mutation set (false-heal rate on deleted/gated/error-injected cases) | generated | *TBD (target ≥200)* | *TBD* | *TBD (target upper bound ≤1.5%)* |
| Adversarial AST guard suite (cheat rejection) | unit suite | *TBD (≥20 cases)* | *TBD (target 100%)* | — |

*(Synthetic `evals/dev-set/` results are regression tests only and are never quoted here as a benchmark.)*

---

## When NOT to use healgate

- **Separate-repo E2E suites** running against staging with no app `git diff` — healgate will conservatively return `UNKNOWN`.
- **Expecting broad "AI self-healing"** — v1 auto-fix intentionally covers only `6.4%–10.6%` (95% CI: `2.2%–22.6%`) of real-world drift commits measured in our corpus. ARIA role changes (`14.9%`), value assertions (`14.9%`), and POM/multi-file refactors (`36.2%`) are triaged, not patched.
- **Playwright `< 1.57.0`** or suites with `trace: 'off'` (v1 relies on trace format `v8–v10` + `error-context.md`).
- **Dynamic/CMS/third-party labels** that do not appear as literal `-`/`+` pairs in your PR diff.

---

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
