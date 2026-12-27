# Contributing to healgate

Thanks for helping make Playwright failure triage deterministic and trustworthy.

## Development Setup

Requirements: **Node.js `>= 20`** and **pnpm** (`corepack enable` or `npm i -g pnpm`).

```bash
pnpm install
pnpm lint          # Biome lint + formatting check
pnpm typecheck     # TypeScript check across all workspace packages
pnpm test          # Vitest unit, integration & security suites
pnpm build         # Build @healgate/reporter, healgate CLI, and Action bundle
pnpm audit:deps    # Enforce zero native deps & tiny fflate-only reporter
pnpm smoke:pack    # Pack tarballs, inspect contents, and run cold-start smoke tests
```

Run evaluation suites:

```bash
pnpm eval:triage   # Deterministic triage benchmark (evals/triage-corpus/)
pnpm eval:dev      # Live Chromium 20-scenario synthetic regression suite (requires Playwright browser)
```

## Non-Negotiable Architecture Rules

1. **Zero native dependencies:** never add `better-sqlite3`, `node-gyp`, or native addons.
2. **Tiny reporter:** `@healgate/reporter` runtime `dependencies` must remain strictly `["fflate"]`.
3. **Node.js only for Playwright:** use `execFile`, never shell string interpolation.
4. **Defense-in-depth redaction:** redact before writing `.gatekeeper/` JSONL and again before CLI/Action output. Never weaken redactor rules or safety caps to make a test pass.
5. **No LLM in v1:** v1 is deterministic triage-only (`comment`-only Action; never edits user files).

## Evaluation Integrity (Anti-Cheat Policy)

- **Never modify frozen `held-out` files** in `evals/corpus/` or `evals/triage-corpus/`, and never tune heuristics against `held-out` splits.
- Tune only against `evals/dev-set/` and `tuning` splits.
- New community-submitted failure cases go into a new split (never retrofitted into the frozen v1 `held-out` split).
- Always report metrics with `n`, 95% confidence intervals, split name, and repo-clustering/annotator caveats.

## Submitting a Failure That Tricked healgate

Found a real Playwright failure that `healgate` misclassified (especially a false `UI_DRIFT` on an actual app bug, or a noisy benign endpoint)? Open an issue using the **"Submit a failure that tricked us"** template with a redacted snippet or minimal reproduction.
