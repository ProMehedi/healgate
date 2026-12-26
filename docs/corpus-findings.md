# Phase 0 — Real-World Drift Corpus Findings (`docs/corpus-findings.md`)

> **Date:** 2026-12-27 · **Tools:** [evals/tools/mine.ts](../evals/tools/mine.ts), [evals/tools/build-corpus.ts](../evals/tools/build-corpus.ts), [evals/tools/labels.json](../evals/tools/labels.json)
> **Corpus:** [evals/corpus/](../evals/corpus/) (`47` valid drift cases from `74` mined candidates across `13` permissive-licensed OSS repos; frozen split in [evals/corpus/splits.json](../evals/corpus/splits.json)).
> **Secret scan:** `0` secret hits across all committed JSON manifests and `.patch` files.

## Headline Gate Metric (Step 0.5)

| Metric | `k / n` | Share | 95% Wilson CI |
| :-- | :-- | :-- | :-- |
| **v1 In-scope (relaxed: `LITERAL_RENAME` + `I18N_RENAME`)** | **`5 / 47`** | **`10.6%`** | **`4.6% – 22.6%`** |
| **v1 In-scope (strict: single-spec exact 1:1 literal rename only)** | **`3 / 47`** | **`6.4%`** | **`2.2% – 17.2%`** |
| Hypothetical: relaxed + ARIA role changes *(7 cases)* | `12 / 47` | `25.5%` | `15.3% – 39.5%` |
| Hypothetical: relaxed + `VALUE_ASSERTION_ONLY` *(7 cases)* | `12 / 47` | `25.5%` | `15.3% – 39.5%` |

*(Strict excludes `mattermost--cfff5355` because the PR also touched a second spec file, and `mattermost--80e24d42` because it matched a substring around `{type}` interpolation rather than a full literal.)*

### Step 0.5 Decision (Preliminary — Pending Step 0.4 Storyboard Sign-off)

- **Relaxed (`10.6%`) sits at the bottom edge of `10–30%`; strict (`6.4%`) is `<10%`.**
- **Decision:** **Triage is unequivocally the headline product.** Deterministic literal-rename auto-fix stays narrow, honest, and secondary — never marketed as "auto-heals most UI drift."
- **High-leverage v1.1 insight:** In real modern Playwright repos, **ARIA role changes** (`button→link`, `menuitem→menuitemradio`, `dialog→main`, `main→region`) are **`14.9%` (`7/47`)** — just as common as **`VALUE_ASSERTION_ONLY` (`14.9%`, `7/47`)** and **larger than pure string renames (`10.6%`)**. Supporting diff-proven role swaps and value-assertion literals belongs ahead of any LLM work.

---

## Category Breakdown (`n = 47` Valid Drift Cases, `74` Total Candidates)

| Category | Count | Share of Valid Drift | In v1 Auto-Fix Scope? |
| :-- | --: | --: | :-- |
| `LITERAL_RENAME` | 3 | 6.4% | Yes |
| `I18N_RENAME` | 2 | 4.3% | Yes (relaxed) |
| `DYNAMIC_OR_COMPONENT_PROP` | 18 | 38.3% | No |
| `MULTI_FILE_OR_POM` | 17 | 36.2% | No |
| `VALUE_ASSERTION_ONLY` | 7 | 14.9% | No (v1.1) |
| *(Discarded: `NOT_DRIFT`)* | *27* | *(excluded)* | — |

### Notable Sub-Patterns Discovered in Real History

- **ARIA role / a11y refactors (`7/47`, 14.9%):** e.g. `epicweb-dev/epic-stack` (`button→link`, `button→menuitem`), `mattermost/mattermost` (`menuitem→menuitemradio` across single and multi-spec commits).
- **Test-attribute / locator-strategy migrations (`7/47`):** e.g. `freeCodeCamp` (`data-playwright-test-label` → `data-testid`), `AFFiNE` (CSS → `getByTestId`, `getByText` → `getByTestId`), `payload` (`locator('tr')` → `getByRole('row')`), `strapi` (`getByLabel` → `[data-strapi-widget-id]`), `activepieces` (CSS → `getByTestId`).
- **POM / helper extraction (`36.2%` multi-file/POM overall):** single-file `.spec.ts` scope lock excludes more than a third of real drift PRs.
- **External / dynamic copy:** e.g. `saleor-dashboard` PostHog survey strings and `epic-stack` Conform/Zod library validation messages — neither has an old→new literal pair in the app diff.

### The 5 In-Scope Cases (Exact Ground Truth)

| ID | Repo | Category | Expected Patch | Nuance |
| :-- | :-- | :-- | :-- | :-- |
| `actualbudget__actual--ea551608` | `actualbudget/actual` | `LITERAL_RENAME` | `'General'` → `'Global'` | Clean 1:1 `t('General')` → `t('Global')` in TSX |
| `actualbudget__actual--9ab36c24` | `actualbudget/actual` | `LITERAL_RENAME` | `'New browser storage engine'` → `'Browser storage engine'` | Clean 1:1 `<Trans>` rename (unrelated helper touched in same PR) |
| `supabase__supabase--2400e953` | `supabase/supabase` | `LITERAL_RENAME` | `'Create a new hook'` → `'Create webhook'` | Also added `exact: true` in human fix to disambiguate |
| `mattermost__mattermost--cfff5355` | `mattermost/mattermost` | `I18N_RENAME` | `'Try it out'` → `'Try now'` | Clean `en.json` key change; commit also touched a 2nd spec |
| `mattermost__mattermost--80e24d42` | `mattermost/mattermost` | `I18N_RENAME` | `'management attribute of type rank'` → `'linked to an attribute of type rank'` | Substring inside `en.json` `defaultMessage` around `{type}` |

---

## Methodology & Anti-Bias Design

1. **Candidate discovery without literal-match filtering:** [evals/tools/mine.ts](../evals/tools/mine.ts) scanned up to `1,800` non-merge commits across active, permissive-licensed (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `MPL-2.0`) OSS repos, capturing commits touching both a Playwright spec file (excluding Vitest/Jest/RTL `*.test.tsx` and Cypress) where a locator or web-first assertion string literal changed, and ≥1 non-test app/i18n file. **Crucially, it did NOT require the old/new literal to appear verbatim in `appDiff`**, preventing artificial inflation of the in-scope rate.
2. **Initial broad sweep (42 repos, depth 350)** identified the highest-yield Playwright repos; **deep pass (16 active repos, depth 1,800, up to 12 hits/repo)** produced `74` candidates (`refinedev/refine` hit the 180s `git log` timeout and was skipped).
3. **Manual labeling:** Every candidate was inspected against its actual `appDiff` and assigned one of the 6 plan categories plus a `subCategory` in [evals/tools/labels.json](../evals/tools/labels.json).
4. **Stratified frozen split:** `60%` `tuning` (`28` cases) / `40%` `held-out` (`19` cases), sorted deterministically by commit SHA within each category. **Do not tune heuristics against the `held-out` split.**

### Repositories Represented (`13`)

`activepieces/activepieces` (MIT) · `actualbudget/actual` (MIT) · `epicweb-dev/epic-stack` (MIT) · `freeCodeCamp/freeCodeCamp` (BSD) · `home-assistant/frontend` (Apache-2.0) · `mattermost/mattermost` (MIT) · `payloadcms/payload` (MIT) · `saleor/saleor-dashboard` (BSD) · `sanity-io/sanity` (MIT) · `strapi/strapi` (MIT) · `supabase/supabase` (Apache-2.0) · `tinacms/tinacms` (Apache-2.0) · `toeverything/AFFiNE` (MIT)

### Known Sampling Limitations

- **Committed PRs vs pre-push local failures:** Git history captures merged PRs (biased toward multi-file refactors and larger changes); tiny 1-line label renames fixed before merge or inside smaller SaaS apps may be slightly higher in practice.
- **Wide 95% CIs at `n = 47`:** `10.6%` spans `4.6%–22.6%`. Re-run mining on additional repos post-alpha to narrow CIs before publishing benchmark claims.
- **One repo timed out:** `refinedev/refine` timed out during `git log -n 1800`.
- **Two `mattermost` `en.json` patches** (`cfff5355`, `80e24d42`) were re-extracted directly because the miner's 20 KB `appDiff` cap truncated `en.json`.
- **Diff-only cases:** These validate the `git diff` correlator and patch planner, not runtime `trace.zip` signals.
