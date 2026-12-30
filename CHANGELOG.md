# Changelog

All notable changes to `healgate` and `@healgate/reporter` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-31

### Added

- **"Sign In Once" authenticated testing (`storageState`) across Studio & CLI:**
  - Local auth session store (`.healgate/auth/<profile>.json`, atomic `0600` writes, auto-`.gitignore` protection, zero secret leakage in public status APIs) with registrable-host cookie filtering so third-party OAuth/SSO cookies (Google, GitHub, Okta, etc.) stay out of project files.
  - Headed Chromium capture controller (`POST /api/auth/capture/{start,save,cancel}`, `GET /api/auth`, `DELETE /api/auth`) with `409` mutex guards and automatic cleanup on manual window close or server shutdown.
  - `healgate auth <login|status|clear>` CLI subcommand plus `--no-auth` on `healgate run` and `healgate create`.
  - Studio **Settings → Auth Session** card (with 2-click Clear confirmation and copyable custom `playwright.config.ts` snippet when needed), clickable **Session** indicator in the sidebar, and **Use saved session** toggle in Flow Builder.
  - Logged-out flows compiled with `useAuth: false` emit standard Playwright `test.use({ storageState: { cookies: [], origins: [] } })` so authenticated and logged-out specs coexist cleanly in Studio and CI.
- **Multi-flow & Run-all execution on the Flows page & CLI (`@healgate/studio`):**
  - Added **Run all (N) · $0** and multi-select checkboxes (**Select all**, **Clear**, and **Run selected (K) · $0**) on the **Flows** page to run multiple selected flows or the entire suite in a single `$0`-token Playwright invocation.
  - Extended `POST /api/run` (`{ flows: string[] }`), `RunRecord` (`flowSlugs`, `specFilters`), **Runs & Triage** Re-run, and `healgate run [flow-or-spec...]` to accept and track multiple flow targets cleanly.
- **Ambiguous DOM & strict-mode colliding labels (`@healgate/gatekeeper`):**
  - Surfaces exact matched DOM labels when failing closed to `UNKNOWN` on near-duplicate controls or Playwright strict-mode collisions.
- **Cancellable SSE Flow Builder & Playwright runs:**
  - Propagates `AbortSignal` on client disconnect / **Stop** button click to immediately halt BYOK AI exploration and terminate spawned Playwright runs.

### Security

- Hardened local Studio HTTP server against DNS rebinding and cross-localhost CSRF by enforcing strict `Host` and exact-port `Origin` validation, requiring a per-launch random `X-Healgate-Session` token (constant-time verified) on all mutating `/api/*` endpoints, and adding `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- Blocked git option/flag injection on `--base-ref` and CI base-ref environment variables (`isSafeGitRefName` + `--end-of-options`).
- Strengthened `validateRewrittenSpec` to block concatenation bypasses, `require()`, dynamic `import()`, `process.*` internals, `globalThis` lookups, and unauthorized AI imports.

### Fixed

- Fixed `healgate auth login` CLI exit-code race where a successful save triggered `onClosed` and exited `1`.
- Prevented stale `.gatekeeper/latest.json` triage bleed when a Playwright run exits before writing fresh bundles, and refreshed `latest.json` on clean passing runs.
- Fixed `DELETE /api/flows/:slug?deleteSpec=true` returning `404` on untracked existing spec files.
- Synced persisted `steps[]` in `.healgate/flows/<slug>.json` on 1-click `UI_DRIFT` apply and hardened backtick template-literal escaping.
- Fixed mobile (`390px`) Studio top-bar clipping, aligned responsive shell breakpoint (`48rem`) with Tailwind `md:`, added mobile theme toggle, `prefers-reduced-motion` support, single-`<h1>` modal semantics, WCAG 2.5.8 target height on the sidebar Session button, and route-level code splitting for faster initial Studio loads.
- Fixed GitHub Action PR comment truncation so truncated reports always close open Markdown fences and `<details>` blocks.
- Added friendly Node.js `>= 22` guard in `healgate` CLI Studio dispatcher, excluded `.js.map` files from published npm tarballs, updated `@healgate/studio`'s `healgate` dependency to `>=0.3.1 <1.0.0`, and removed unused 23.4 MB media binaries from `docs/assets/`.

## [0.3.1] - 2026-12-29

### Added

- **Live execution console & Watch browser toggle (`@healgate/studio`):**
  - Inline live Playwright output console, spinning **Running...** state, pass/fail completion summary, toast notification, and **Inspect run →** shortcut directly inside **Flows** and **Runs & Triage**.
  - Added **Watch browser** toggle next to **Run ($0)** in **Flows** and **Re-run ($0)** in **Runs & Triage**.
- **Compact Settings redesign (`@healgate/studio`):**
  - Replaced stacked vertical Settings cards with a compact 2-column layout (grouped sub-navigation rail, hairline-divided inline rows, tabbed BYOK provider keys with live configured status dots, and segmented scope/theme controls).
- **Project Switcher deletion (`@healgate/studio`):**
  - Added an inline remove button with confirmation modal (including optional `~/.healgate/workspaces` cleanup for URL workspaces) directly inside the Project Switcher dropdown.
- **Observation-only `waitForContent` tool & `nth` disambiguation:**
  - Lets the AI browser explorer wait for async SPA hydration/content without emitting `waitForTimeout()` into compiled Playwright specs.
  - Supports explicit `nth` indices only when disambiguating strict-mode collisions on repeated controls.

### Fixed

- **SPA hydration settling & ARIA snapshot truncation (`@healgate/studio`):**
  - Waits for client hydration and in-flight `document`/`script`/`xhr`/`fetch` requests to settle after `goto()` and interactions instead of snapshotting splash screens at `domcontentloaded`.
  - Preserves both head and tail (plus visible `[role="dialog"]` content) when bounding large ARIA snapshots (`16,000` chars) so floating cart bars and bottom controls remain visible.
  - Blocked redundant same-path `goto` reloads and runaway consecutive `goto` guessing loops; raised action/navigation/remote reachability timeouts and default `maxSteps` (`35`), and emitted `test.setTimeout(60_000)` on flows with `>= 12` steps.
  - Derived the default Flow Builder starting route from `baseURL` subpaths (e.g. `https://example.com/store` → `/store`).
- **Duplicate flow name protection:**
  - Blocks duplicate flow names (case-insensitive, whitespace-normalized, and slug-aware) inline in Flow Builder, before spending AI tokens in `createFlowFromPrompt`, and with HTTP `409` on `POST /api/flows/create` and `PUT /api/flows/:slug`.
  - Disambiguates both slug and display name when AI auto-generates a colliding flow name.

## [0.3.0] - 2026-12-28

### Added

- **Multi-project & live website URL support (`@healgate/studio`):**
  - Sidebar **Project Switcher** and **Add Project** modal supporting both **Website URLs** (`healgate studio --url https://...`) and **Local repositories** without restarting Studio.
  - Managed URL workspaces under `~/.healgate/workspaces/` sharing a single Playwright + `@healgate/reporter` runtime (`< 50ms` to add additional sites).
  - Global BYOK API key storage (`~/.healgate/.env.local`, `0600`) shared across all projects with optional per-project overrides, plus editable project display name, `baseURL`, and `devCommand` in Settings.
  - Welcome mode when launching `healgate studio` outside a project directory, and automatic reuse of the last-used project or existing `--url` workspace.
- **Visual Flow Editor & $0 manual editing:**
  - Dedicated **Flow Builder** with live streaming visual step cards (`Visual Flow | Code` toggle) and inline editing right after exploration.
  - Persisted structured `steps[]` in `.healgate/flows/<slug>.json` and `PUT /api/flows/:slug` supporting both visual step recompilation (`mode: "steps"`) and direct Playwright TypeScript code editing (`mode: "code"`) at **$0 tokens**.
- **DeepSeek BYOK provider:** Added `deepseek` (`DEEPSEEK_API_KEY`, `deepseek-chat`, `deepseek-reasoner`) alongside OpenAI, Anthropic Claude, and Google Gemini.
- **Redesigned Studio UI:** Migrated Studio web controls to `shadcn/ui` primitives (`radix-ui`), added Light / Dark / System theme switching, `prism-react-renderer` syntax highlighting for specs and unified diffs, and interactive activity / verdict breakdown charts.

### Fixed

- Hardened the AI browser explorer (`explorer.ts`) to fail immediately on HTTP `>= 400` responses, stop cleanly via a new `cannotComplete` tool when requested routes/elements do not exist, and require `finish()` plus at least one assertion before saving a spec.
- Fixed streaming code line-alignment glitches in `CodeBlock.tsx` and header wrapping/height jumps on long flow slugs in `TestActivityChart`.
- Updated `@healgate/studio` dependency on `healgate` from `^0.1.3` to `^0.2.0`.

## [0.2.0] - 2026-12-28

### Added

- **`@healgate/studio` & unified `healgate` CLI (`init`, `studio`, `create`, `run`, `rewrite`):**
  - `healgate init`: auto-detects Next.js, Vite, SvelteKit, Nuxt, Astro, Remix/React Router, CRA, and package managers (`pnpm`/`npm`/`yarn`/`bun`), installs `@playwright/test` + `@healgate/reporter`, configures `playwright.config.{ts,mjs}` (preserving existing configs unless `--force`), and updates `.gitignore`.
  - `healgate studio`: local-only (`127.0.0.1:4100`) HTTP + SSE server and bundled React + Tailwind v4 QA Studio dashboard with Overview, Flows spec viewer, live SSE runner output, `healgate` Failure Inspector, and masked BYOK API key management (`.healgate/.env.local`, `0600`).
  - `healgate create "<prompt>"`: bounded ARIA-snapshot browser explorer using BYOK OpenAI, Anthropic, or Google Gemini **once** to compile live-verified standard `tests/<slug>.spec.ts` files and verify them with plain Playwright at **$0 tokens**.
  - `healgate run`: executes compiled Playwright tests at **$0 token cost forever**, persists 30-run history under `.healgate/runs/`, and automatically attaches `healgate triage` Pre-Heal Gate verdicts on failures.
  - **$0 1-click `UI_DRIFT` apply & explicit `healgate rewrite`:** unified diff previews, live plain-Playwright verification, atomic byte-exact rollback on failure, and strict Pre-Heal Gate enforcement (`APP_ERROR` blocked).
- Kept `healgate` CLI (`triage`/`demo`), `@healgate/reporter` (`fflate`-only), and the `node24` GitHub Action 100% zero-LLM and lightweight for CI by lazily dispatching Studio commands to `@healgate/studio`.

## [0.1.3] - 2026-12-28

### Fixed

- Filtered dev-server HMR/live-reload WebSocket and console noise (`/_next/hmr`, `/_next/webpack-hmr`, `/__webpack_hmr`, `/__vite_ping`, `/@vite/`, `/sockjs-node`, plus `%c`-prefixed React DevTools notices) in `@healgate/gatekeeper` so Next.js 16 / Vite dev-server HMR warnings no longer mask real `UI_DRIFT`.
- Added deduplicated inline `evidenceDetails` snippets (collapsing repeated errors with `×N` counts) and read-only 1-line suggested `UI_DRIFT` locator diffs to `healgate triage` CLI and PR comments.
- Surfaced diagnostic-only `git diff` rename context on `APP_ERROR` verdicts while keeping the Pre-Heal Gate strictly fail-closed (`BLOCKED`).

## [0.1.2] - 2026-12-27

### Fixed

- Resolved `@healgate/reporter` project root from `config.configFile` (falling back to `process.cwd()` when `config.rootDir` is a subdirectory) so `.gatekeeper/` is written at the repo root instead of inside `testDir` (e.g. `./tests/.gatekeeper/`).
- Documented `include-hidden-files: true` for `actions/upload-artifact@v4` when uploading `.gatekeeper/` shard bundles, and surfaced that hint in the Action's empty-glob warning.

## [0.1.1] - 2026-12-27

### Fixed

- Normalized `bin.healgate` path in `packages/cli/package.json` (`dist/index.js`) to eliminate npm 11 publish warnings.
- Removed `../` from `aggregate/action.yml` `runs.main` by routing through `aggregate/index.cjs` for strict GitHub Actions subdirectory action compatibility.
- Added workflow concurrency cancellation to `.github/workflows/ci.yml`.

## [0.1.0] - 2026-12-27

### Added

- **`@healgate/reporter`:** Fail-safe, zero-native-dependency Playwright reporter (`fflate`-only runtime dependency) supporting Playwright `>= 1.57.0` (`trace.zip` formats `v8`, `v9`, `v10`), streaming `fflate.Unzip` salvage on truncated ZIPs (`code: 13`), MIME-based body extraction (`.htc` `text/x-component` RSC Flight support), delta `frame-snapshot` decoding, secret redaction before disk persistence, and plain JSONL state under `.gatekeeper/`.
- **`healgate` CLI:**
  - `healgate demo`: zero-setup offline replay of 4 curated golden Playwright `v10` traces (`< 5 s`, no API key, no browser download, zero file edits) showcasing GraphQL `200 OK` `errors[]` + RSC Flight blocking, Error Boundary DOM collapse heuristic blocking, and diff-proven `UI_DRIFT`.
  - `healgate triage`: deterministic Stage 1–3 failure classifier (`FLAKE`, `APP_ERROR`, `VALUE_MISMATCH`, `UI_DRIFT`, `UNKNOWN`), root-cause clustering, cited evidence IDs, `--explain`, `--verbose`, `--json`, `--base-ref`, `--no-repro`, and `gatekeeper.config.{json,ts,mts,mjs,js}` support.
- **Comment-only GitHub Action (`ProMehedi/healgate@v1` & `ProMehedi/healgate/aggregate@v1`):**
  - Self-contained `node24` bundle (`contents: read`, `pull-requests: write` only).
  - Upserts one PR comment (`<!-- gatekeeper-report -->`) + `$GITHUB_STEP_SUMMARY` + structured outputs.
  - Multi-shard JSONL aggregation with cross-shard deduplication and clustering.
  - Shallow-clone warning (`fetch-depth: 0`), app reachability probe before Stage 1 re-run, and graceful fork-PR HTTP `403` fallback.
- **Evaluations & security:**
  - Real-app triage benchmark (`evals/triage-corpus/`, `n = 42` across 6 MIT OSS apps; frozen `held-out` `n = 15`: `14/15 = 93.3%` accuracy, `0/11` false `UI_DRIFT`).
  - Synthetic 20-scenario dev regression suite (`evals/dev-set/`).
  - Adversarial security suite verifying zero canary secret leakage, prompt-injection & destructive-swap refusal, zip-bomb/traversal caps, and prototype-pollution protection.
