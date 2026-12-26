# Trace Feasibility Spike Scripts (`scripts/spike/`)

Reproducible harness used in Phase 0 (Step 0.2) to record and analyze real Playwright traces across trace formats `v8` (`1.57.0`), `v9` (`1.63.0`), and `v10` (`1.66.1`), and to benchmark `fflate` extraction on synthetic 48–50 MB traces.

> These scripts are kept outside the root `package.json` runtime dependencies so the workspace stays dependency-free until Phase 1.

## Files

- `app.mjs` — dual-origin local HTTP server (`127.0.0.1:4310` UI + `127.0.0.1:4311` API) serving GraphQL `200` errors, Next.js RSC Flight (`text/x-component`) error frames, `500` responses, large JSON (`500 KB`–`12 MB`), binary payloads, aborted/socket-drop requests, DOM collapse, and popups.
- `spike.spec.mjs` — 10 failing Playwright tests exercising every scenario with `retries: 1` and `trace: 'retain-on-failure'`.
- `inspector-reporter.mjs` — minimal Playwright reporter dumping `result.steps`, `result.attachments`, `retry`, and `errors` into `reporter-dump.json` alongside copied trace/error-context artifacts.
- `playwright.config.mjs` — Playwright config referencing `spike.spec.mjs` and `inspector-reporter.mjs`.
- `analyze.mjs` — pure-JS `fflate` trace inspector verifying archive layout, time-base deltas, network bodies, console/`pageerror`, snapshots, and timeout traces.
- `bench-50mb.mjs` — synthetic 48–50 MB trace unzip + JSONL parse benchmark (`fflate` full vs selective filter).

## Reproducing in an Isolated Temp Directory

```bash
TMP=$(mktemp -d)
cd "$TMP" && npm init -y
npm install fflate @playwright/test@1.66.1   # or 1.63.0 (v9) or 1.57.0 (v8)
npx playwright install chromium --only-shell

# Terminal 1: start spike servers
node /path/to/repo/scripts/spike/app.mjs

# Terminal 2: record traces (copies spec next to installed @playwright/test)
cp /path/to/repo/scripts/spike/{spike.spec.mjs,playwright.config.mjs} "$TMP/"
SPIKE_OUT_DIR="$TMP/out" SPIKE_REPORTER=/path/to/repo/scripts/spike/inspector-reporter.mjs \
  npx playwright test -c "$TMP/playwright.config.mjs" || true

# Analyze recorded traces & run 50 MB synthetic benchmark
NODE_PATH="$TMP/node_modules" node /path/to/repo/scripts/spike/analyze.mjs "$TMP/out"
NODE_PATH="$TMP/node_modules" node /path/to/repo/scripts/spike/bench-50mb.mjs
```
