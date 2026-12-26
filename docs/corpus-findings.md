# Phase 0 — Real-World Drift Corpus Findings (`docs/corpus-findings.md`)

> **Date:** 2026-12-27 · **Tools:** [evals/tools/mine.ts](../evals/tools/mine.ts), [evals/tools/build-corpus.ts](../evals/tools/build-corpus.ts), [evals/tools/labels.json](../evals/tools/labels.json)
> **Corpus:** [evals/corpus/](../evals/corpus/) (`47` valid drift cases from `74` mined candidates across `13` permissive-licensed OSS repos; frozen split in [evals/corpus/splits.json](../evals/corpus/splits.json); third-party license attribution in [evals/corpus/NOTICE.md](../evals/corpus/NOTICE.md)).
> **Secret scan:** `0` secret hits across all committed JSON manifests and `.patch` files.
> **Purpose of this dataset:** Scope-sizing & design-discovery study for the Phase 0 gate — **NOT** a publishable fix precision/recall benchmark (see Limitations below).

## Headline Gate Metric (Step 0.5 — Revised After Audit)

| Metric                                                                                                           | `k / n`      | Share      | Naive Wilson 95% CI _(see clustering caveat)_ |
| :--------------------------------------------------------------------------------------------------------------- | :----------- | :--------- | :-------------------------------------------- |
| **All labeled in-scope (`LITERAL_RENAME` + `I18N_RENAME`)**                                                      | **`4 / 47`** | **`8.5%`** | `3.4% – 19.9%`                                |
| **Single-spec literal only** _(excludes `mattermost--cfff5355`, 2-spec commit)_                                  | **`3 / 47`** | **`6.4%`** | `2.2% – 17.2%`                                |
| **Cleanest 1:1 literal without extra options** _(also excludes `supabase--2400e953`, which added `exact: true`)_ | **`2 / 47`** | **`4.3%`** | `1.2% – 14.2%`                                |
| Single-spec ARIA role swaps (`DYNAMIC_OR_COMPONENT_PROP:role-change`)                                            | `4 / 47`     | `8.5%`     | —                                             |
| Multi-spec ARIA role swaps (`MULTI_FILE_OR_POM:role-change-multi-spec`)                                          | `2 / 47`     | `4.3%`     | —                                             |
| `VALUE_ASSERTION_ONLY` (`toHaveText`, `toHaveValue`, `toHaveAttribute`, etc.)                                    | `7 / 47`     | `14.9%`    | —                                             |

### Step 0.5 Decision (Signed Off 2026-12-27)

- **Under every definition (`4.3%`, `6.4%`, `8.5%`), v1 literal auto-fix coverage falls below the `<10%` Step 0.5 gate threshold.**
- **Decision: Follow the gate honestly — ship triage-only for v1** (failure triage & pre-heal gate: Reporter + `trace.zip` extractor + redactor + Stage 1–3 deterministic verdicts + `triage` CLI + comment-only GitHub Action).
- **Automated patching (`Phase 2`) is deferred to v1.1 / stretch** until real-world triage usage shows whether fixing narrow literal renames (or adding single-spec ARIA role swaps + value-assertion literals) is worth the complexity.
- **Note on earlier audit correction:** `mattermost__mattermost--80e24d42` (`'management attribute of type rank'` vs `en.json` `'...of type {type}...'`) was initially misclassified as `I18N_RENAME`; runtime interpolation cannot be patched as a literal added in the diff, so it has been reclassified to `DYNAMIC_OR_COMPONENT_PROP:i18n-interpolated-substring`. An earlier draft also overcounted ARIA role swaps by accidentally including `epic-stack--33d61930` (a dynamic name → `aria-label` change) and multi-spec role changes into a single projection; corrected above (`4/47 = 8.5%` single-spec, `2/47 = 4.3%` multi-spec).

---

## Category Breakdown (`n = 47` Valid Drift Cases, `74` Total Candidates)

| Category                    | Count |                          Share of Valid Drift | In v1 Literal-Fix Scope?       |
| :-------------------------- | ----: | --------------------------------------------: | :----------------------------- |
| `LITERAL_RENAME`            |     3 |                                          6.4% | Yes _(1 needed `exact: true`)_ |
| `I18N_RENAME`               |     1 |                                          2.1% | Borderline _(2-spec commit)_   |
| `DYNAMIC_OR_COMPONENT_PROP` |    19 |                                         40.4% | No                             |
| `MULTI_FILE_OR_POM`         |    17 |                                         36.2% | No                             |
| `VALUE_ASSERTION_ONLY`      |     7 |                                         14.9% | No                             |
| _(Discarded: `NOT_DRIFT`)_  |  _27_ | _(excluded; miner precision `47/74 = 63.5%`)_ | —                              |

### The 4 Labeled In-Scope Cases (Exact Ground Truth & Caveats)

| ID                                 | Repo                    | Category         | Expected Patch                                              | Caveat                                                                      |
| :--------------------------------- | :---------------------- | :--------------- | :---------------------------------------------------------- | :-------------------------------------------------------------------------- |
| `actualbudget__actual--ea551608`   | `actualbudget/actual`   | `LITERAL_RENAME` | `'General'` → `'Global'`                                    | Clean 1:1 `t('General')` → `t('Global')` in TSX                             |
| `actualbudget__actual--9ab36c24`   | `actualbudget/actual`   | `LITERAL_RENAME` | `'New browser storage engine'` → `'Browser storage engine'` | Clean 1:1 `<Trans>` rename (unrelated test helper touched in same PR)       |
| `supabase__supabase--2400e953`     | `supabase/supabase`     | `LITERAL_RENAME` | `'Create a new hook'` → `'Create webhook'`                  | Human also added `exact: true`; pure literal swap risks strict-mode failure |
| `mattermost__mattermost--cfff5355` | `mattermost/mattermost` | `I18N_RENAME`    | `'Try it out'` → `'Try now'`                                | Clean `en.json` key rename; PR commit also touched a second spec file       |

### Notable Out-of-Scope Patterns Observed

- **Multi-file / POM refactors (`17/47`, 36.2%):** single-file `.spec.ts` edits miss more than a third of real drift commits.
- **ARIA role / a11y refactors (`6/47`, 12.8% total: `4` single-spec + `2` multi-spec):** e.g. `button→link`, `button→menuitem`, `menuitem→menuitemradio`, `dialog→main`.
- **Test-attribute & locator-strategy migrations (`7/47`):** e.g. `data-playwright-test-label` → `data-testid`, CSS → `getByTestId`, `getByText` → `getByTestId`, `getByLabel` → `[data-strapi-widget-id]`.
- **Value assertions (`7/47`, 14.9%):** `toHaveText`, `toContainText`, `toHaveValue`, `toHaveAttribute`.
- **Runtime interpolation / external copy:** i18n `{type}` placeholders (`mattermost--80e24d42`), external PostHog survey copy (`saleor--88aa0353`), third-party Conform/Zod validation errors (`epic-stack--f66eb3c0`).

---

## Methodology & Known Limitations (Read Before Citing)

1. **Unbiased candidate discovery:** [evals/tools/mine.ts](../evals/tools/mine.ts) scanned up to `1,800` non-merge commits across permissive-licensed OSS Playwright repos (`42` screened at depth `350`; `16` active Playwright repos deep-mined at depth `1,800`, with `refinedev/refine` timing out). It captured commits touching both a Playwright spec file (excluding RTL/Jest `*.test.tsx` and Cypress) where a locator or web-first assertion literal changed and ≥1 non-test app/i18n file — **without requiring the old/new literal to appear in `appDiff`**.
2. **Repo clustering (important!):** `13` repos yielded valid drift cases (below the plan's `30–50` target), and **the top 5 repos account for `30/47 (63.8%)`** (`mattermost`: 9, `epic-stack`: 6, `actualbudget`: 5, `payload`: 5, `AFFiNE`: 5). Because cases within a repo are not independent, **the naive Wilson 95% CIs above understate true uncertainty**.
3. **Single-annotator labeling:** All `74` candidates were labeled by one reviewer with no second rater or inter-rater agreement check; borderline splits between `DYNAMIC_OR_COMPONENT_PROP` and `MULTI_FILE_OR_POM` involve judgment calls.
4. **Same-commit selection bias (unknown direction):** Mining single commits captures squash-merged PRs (common in several mined repos) but misses multi-commit PRs on non-squashed repos where a follow-up `"fix e2e"` commit lands separately without an app diff. The direction and magnitude of this bias are unknown.
5. **Insufficient statistical power for a fix benchmark:** The frozen `held-out` split (`n = 19`) contains too few in-scope positives (`1–2` cases) to produce meaningful precision/recall estimates. This corpus is therefore **not** used as a published auto-fix benchmark; if auto-fix is revisited in v1.1, the corpus must be expanded substantially across more repos and multi-commit PRs first.
6. **Diff-only, not failure traces:** This corpus does not measure triage accuracy (`APP_ERROR` vs `VALUE_MISMATCH` vs `FLAKE` vs `UI_DRIFT` vs `UNKNOWN`). A dedicated **Triage Eval Set** is added in Phase 1.
7. **Patch extraction note:** Two `mattermost` `en.json` diffs (`cfff5355`, `80e24d42`) were re-extracted directly because the miner's 20 KB `appDiff` cap truncated `en.json`.
