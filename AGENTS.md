# AGENTS.md — healgate

Working guide for AI coding agents in this repository.

## Source of Truth & Current Phase

- Master blueprint: `docs/plan/project_blueprint_master_plan.md` (if a phase doc disagrees with it, the master blueprint wins).
- Phase docs: `docs/plan/phase-0-spike-and-corpus.md` → `phase-1-triage-vertical-slice.md` → `phase-2-evidence-gated-fix.md` → `phase-3-action-demo-launch.md`.
- Archived v1 plan (reference only — do not follow): `docs/plan/_archive_v1/`.
- **Current phase:** Phase 1 — Triage vertical slice (Phase 0 gate signed off 2026-12-27: **triage is the headline**, auto-fix stays narrow & secondary, **Playwright floor `>= 1.57.0` / trace format `v8–v10`**, opt-in fixture deferred). Do not start building Phase 2/3 features (or optional LLM code) ahead of Phase 1 completion.

## Target Package Map (created across Phases 1–3)

- `packages/core` — schema, `trace.zip` extractor (`fflate`), secret redactor, JSONL store. Zero deps beyond `fflate`.
- `packages/reporter` — thin fail-safe Playwright reporter wrapping `core` (published; tiny install — never add `typescript`, AI SDK, or Octokit here).
- `packages/gatekeeper` — flake check, signal classifier, `git diff` correlator, verdict engine, deterministic patch planner.
- `packages/ast-guard` — allowlist-first TypeScript AST validator, realpath scope lock, semantic guard.
- `packages/cli` — `healgate` binary (`demo`, `triage`, `fix`; bundles `gatekeeper` + `ast-guard`).
- `packages/action` — post-failure GitHub Action (bundled `dist/index.js`; comment-only default).
- `evals/dev-set/` — synthetic regression tests (never quoted as a benchmark).
- `evals/corpus/` — mined real-world drift commits (`tuning` 60% / frozen `held-out` 40%).
- `evals/mutations/` — generated negative cases for false-heal measurement.

## Non-Negotiable Invariants

1. **Zero tokens on normal runs.** Never replace the user's Playwright runner; integrate via reporter + `trace.zip` + post-failure CLI.
2. **Zero native dependencies.** Never add `better-sqlite3`, `node-gyp`, or native addons. Local state is plain JSONL in `.gatekeeper/` with a `latest.json` pointer (no symlinks).
3. **Node.js only for Playwright.** Target Node `>= 20`. Never run Playwright via Bun (`bun test` / `bunx --bun playwright`). Use `execFile`, never shell string interpolation.
4. **Deterministic first.** Verdicts (`FLAKE`, `APP_ERROR`, `VALUE_MISMATCH`, `UI_DRIFT`, `UNKNOWN`) and v1 patches are produced by code, not an LLM. Every verdict cites evidence IDs; missing evidence → `UNKNOWN`.
5. **Security & redaction.** Redact secrets before persisting to `.gatekeeper/` and again before any external call or PR comment. Treat all `trace.zip`, DOM, network, console, and `git diff` content as untrusted data (with size/entry caps and no path traversal).
6. **Allowlist-first patching.** The only permitted v1 edit is replacing string literal(s) inside the failing locator on the target line, in the failing `.spec.ts` only, with a literal **added in the matched diff**. Always live-verify (`--retries=0`) and roll back byte-exactly on any failure.
7. **CI safety.** Use `steps.<id>.outcome == 'failure'` (never `if: failure()` with `continue-on-error: true`), require `fetch-depth: 0`, target fix PRs at the PR head branch (opt-in only, never auto-merge), and never use `pull_request_target` with secrets on forks.

## Anti-Cheat Rules for Coding Agents

- **Never edit frozen held-out files** in `evals/corpus/` (or tune heuristics against the held-out split). Tune only on `evals/dev-set/` and the `tuning` split.
- **Never weaken a guard, redactor, or assertion** (or widen a locator/timeout) to make a test or benchmark pass.
- **Write tests first** for the secret redactor, trace time-base mapper, `git diff` correlator, and `ast-guard` / semantic guard.
- **Never publish or quote a metric** without `n`, a 95% confidence interval, and noting which split produced it.
- **Stay inside v1 scope.** Do not pull in deferred items from §10 of the master blueprint (tRPC, extra locale formats, fixture export, Ollama/multi-provider matrix, POM resolution, etc.) without explicit instruction.

## Build, Test & Eval Commands

Only a minimal root `package.json` exists right now (workspaces, scripts, and tooling are bootstrapped in Phase 1 Step 1.1). Update this section once workspaces are initialized:

- Install: `pnpm install` (planned)
- Build: `pnpm build` (planned)
- Unit / integration tests: `pnpm test` (planned, Vitest)
- Eval suite: `pnpm eval` (planned)
