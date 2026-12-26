# AGENTS.md — healgate

Working guide for AI coding agents in this repository.

## Source of Truth & Current Phase

- Tracked Phase 0 decisions & specs (authoritative in git):
  - `docs/spike-findings.md` — Phase 0 trace spike + signed-off Decision Gate (`2026-12-27`).
  - `docs/corpus-findings.md` — real-world drift scope study (`n = 47`, `13` repos).
  - `docs/launch-spec.md` — triage-only v1 demo storyboard & Claims → Metrics audit.
- Local planning docs (git-ignored under `/docs/plan/`, kept locally — may not exist in fresh clones): `project_blueprint_master_plan.md`, `phase-0-spike-and-corpus.md`, `phase-1-triage-vertical-slice.md`, `phase-2-evidence-gated-fix.md` _(deferred to v1.1)_, `phase-3-action-demo-launch.md`.
- **Current phase:** **Phase 1 — Triage vertical slice (v1 = triage-only)**.
  - Phase 0 gate signed off `2026-12-27`: literal single-spec rename share was **`4.3%–8.5%` (`2–4/47`, `<10%` gate)** → **v1 ships triage-only** (failure triage & pre-heal gate + comment-only Action).
  - **Playwright support floor:** `>= 1.57.0` (trace formats `v8`, `v9`, `v10` empirically verified); opt-in fixture deferred.
  - **Do NOT build Phase 2 (`packages/ast-guard`, `healgate fix --pr`, or optional LLM code)** in v1 without explicit user instruction.

## Target Package Map (v1 vs v1.1)

- `packages/core` — schema, `trace.zip` extractor (`fflate`, two-pass MIME-based, streaming `Unzip` salvage on truncated ZIPs), secret redactor, JSONL store. Zero deps beyond `fflate`.
- `packages/reporter` — thin fail-safe Playwright reporter wrapping `core` (published as `@healgate/reporter`; tiny install — never add `typescript`, AI SDK, or Octokit here).
- `packages/gatekeeper` — Stage 1 flake check, Stage 2 signal classifier & `git diff` correlator, Stage 3 deterministic verdict engine & clustering.
- `packages/cli` — `healgate` binary (`demo`, `triage` in v1; `fix` deferred to v1.1).
- `packages/action` — post-failure GitHub Action (bundled `dist/index.js`; **comment-only in v1**).
- `packages/ast-guard` — _(deferred to v1.1)_.
- `evals/dev-set/` — synthetic regression tests (never quoted as a benchmark).
- `evals/triage-corpus/` — real labeled Playwright failure traces/cases across all verdicts (`target 30–50`, built in Phase 1 — the headline v1 benchmark).
- `evals/corpus/` — Phase 0 drift scope-sizing study (`47` real OSS commits, `28` tuning / `19` frozen held-out; **not** a fix precision/recall benchmark).

## Non-Negotiable Invariants

1. **Zero tokens on normal runs; no LLM in v1.** Never replace the user's Playwright runner; integrate via reporter + `trace.zip` + post-failure CLI.
2. **Zero native dependencies.** Never add `better-sqlite3`, `node-gyp`, or native addons. Local state is plain JSONL in `.gatekeeper/` with a `latest.json` pointer (no symlinks).
3. **Node.js only for Playwright.** Target Node `>= 20` (verified in CI on Node 20 & 22). Never run Playwright via Bun (`bun test` / `bunx --bun playwright`). Use `execFile`, never shell string interpolation.
4. **Deterministic verdicts with cited evidence.** Verdicts (`FLAKE`, `APP_ERROR`, `VALUE_MISMATCH`, `UI_DRIFT`, `UNKNOWN`) are produced by code and cite evidence IDs; missing evidence → `UNKNOWN`.
5. **Defensive trace parsing.** Support `v8` (`_sha1`), `v9`/`v10` (`_file`); never filter `resources/*` by extension (`text/x-component` uses `.htc`); enforce entry/size caps; fall back to streaming `fflate.Unzip` on truncated ZIPs (`code: 13`); treat `error-context.md` as an opportunistic accelerator with `frame-snapshot` decoding as the guaranteed fallback.
6. **Security & redaction.** Redact secrets before persisting to `.gatekeeper/` and again before any PR comment or external output. Treat all `trace.zip`, `error-context.md`, DOM, network, console, and `git diff` content as untrusted data (with size/entry caps and no path traversal).
7. **CI safety.** Use `steps.<id>.outcome == 'failure'` (never `if: failure()` with `continue-on-error: true`), require `fetch-depth: 0`, keep v1 Action comment-only (`contents: read`, `pull-requests: write`), and never use `pull_request_target` with secrets on forks.

## Anti-Cheat Rules for Coding Agents

- **Never edit frozen held-out files** in `evals/corpus/` or `evals/triage-corpus/` (or tune heuristics against held-out splits). Tune only on `evals/dev-set/` and `tuning` splits.
- **Never weaken a redactor, cap, or assertion** to make a test or eval pass.
- **Write tests first** for the secret redactor, trace time-base mapper, truncated-ZIP handler, and `git diff` correlator.
- **Never publish or quote a metric** without `n`, a 95% confidence interval, repo-clustering/annotator caveats, and noting which split produced it.
- **Stay inside v1 scope.** Do not pull in deferred v1.1 items (auto-fix / `ast-guard` / `fix --pr`, tRPC, extra locale formats, fixture export, LLM/Ollama, POM resolution) without explicit instruction.

## Build, Test & Eval Commands

Workspace layout: `packages/core` and `packages/gatekeeper` are private TypeScript packages exporting `./src/index.ts` directly (no build needed before `typecheck` or `test`); only publishable packages (`@healgate/reporter`, `healgate`) bundle to `dist/` via `tsup`.

- Install: `pnpm install`
- Lint & format: `pnpm lint` / `pnpm lint:fix`
- Typecheck: `pnpm typecheck`
- Unit / integration tests: `pnpm test`
- Build publishable packages: `pnpm build`
- Dependency audit: `pnpm audit:deps`
- Eval suite: `pnpm eval` (planned)
