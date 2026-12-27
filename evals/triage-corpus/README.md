# Real-App Triage Eval Corpus (`evals/triage-corpus/`)

> **Headline v1 Triage Benchmark** — `n = 42` Playwright failure runs recorded live via `@healgate/reporter` across **6 distinct MIT-licensed open-source web applications** (`7` cases per repo, `16.7%` max repo share).

## Provenance & Limitations (Read Before Quoting Numbers)

- **Provenance (`real-oss-app-repro`):** Every `bundle.jsonl` in `cases/` was recorded live in Chromium against an actual running open-source web application (React 18, Vue 3 + Vite, Vue 3 + Pinia/Router, SvelteKit, Next.js App Router + Radix UI, Bootstrap/HTML) using the built `@healgate/reporter`, with `diff.patch` written directly against each repo's real source files.
- **Controlled reproductions, not organic CI crashes:** Failures (renames, API 5xx/4xx/GraphQL/RSC faults, uncaught crashes, flakes, conditional gates, strict-mode violations, destructive swaps) were systematically reproduced across the 6 running OSS apps rather than mined from historical CI artifact archives. Treat held-out metrics as an honest multi-framework baseline on real app DOMs/traces, **not** as a claim about arbitrary private production CI distributions.
- **Single annotator:** All 42 ground-truth labels were assigned by one annotator before running triage on the held-out split.
- **Frozen split discipline:** [splits.json](./splits.json) (`27` `tuning` / `15` `held-out`, stratified across all 5 verdicts and all 6 repos) was frozen **before** running `healgate triage` on any held-out case. Never tune heuristics against `held-out` or edit files in `cases/` belonging to `held-out`.

## Running

```bash
pnpm eval:triage -- --split tuning     # Development & tuning split only (n = 27)
pnpm eval:triage -- --split held-out   # Frozen held-out split (n = 15) — touch once per release
pnpm eval:triage -- --split all        # Full report (separates tuning vs held-out)
```

## Attribution

See [NOTICE.md](./NOTICE.md) for full MIT license attributions and exact commit SHAs of all 6 repositories.
