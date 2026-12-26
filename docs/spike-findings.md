# Phase 0 — Trace Feasibility Spike Findings (`docs/spike-findings.md`)

> **Date:** 2026-12-27 · **Node.js:** `v25.0.0` _(Node 20 floor not yet verified locally; verified via CI matrix in Phase 1.1)_ · **OS:** macOS (arm64)
> **Playwright versions empirically tested:** `1.57.0` (`2025-11-25`, trace **`v8`**), `1.63.0` (`2026-09-04`, trace **`v9`**), and `1.66.1` (`2026-12-17`, trace **`v10`**).
> **Reproducible harness:** [scripts/spike/](../scripts/spike/README.md) · **Golden fixtures:** [packages/core/test/fixtures/golden/](../packages/core/test/fixtures/golden/README.md) (`20` anonymized `.zip` fixtures across `v8`/`v9`/`v10` + 1 truncated-ZIP corruption fixture, `0` PII leaks).

## Phase 0 Decision Gate (Step 0.5 — Revised & Signed Off 2026-12-27)

**Overall outcome:** **GO — ship triage-only for v1** (Playwright failure triage & pre-heal gate: Reporter + `trace.zip` extractor + redactor + Stage 1–3 deterministic verdicts + `triage` CLI + comment-only GitHub Action). **Defer automated patching (`Phase 2`) to v1.1 / stretch** until triage is validated on real failures.

| Step 0.5 Criterion                                                                     | Measured Result                                                                                                                                                                                                           | Final Decision                                                                                                                             |
| :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------- |
| Traces yield network bodies, console, `pageerror`, and snapshots on the version floor? | **Yes — empirically verified on `1.57.0` (`v8`), `1.63.0` (`v9`), and `1.66.1` (`v10`).**                                                                                                                                 | **Keep opt-in fixture deferred.** `trace: 'retain-on-failure'` gives all required signals.                                                 |
| Parser version-variant complexity (`≤ ~3` variants?)                                   | **Yes — 3 format versions (`v8`, `v9`, `v10`)** across ~13 months; exact version boundaries mapped (`1.57–1.62` = `v8`, `1.63` = `v9`, `1.64–1.66` = `v10`).                                                              | **Support floor: Playwright `>= 1.57.0` (`v8–v10`).** Earlier versions (`1.4x–1.56`) are out of v1 scope.                                  |
| In-scope drift share (`LITERAL_RENAME` + `I18N_RENAME`, Step 0.3)                      | **`4/47 = 8.5%`** all labeled in-scope; **`3/47 = 6.4%`** single-spec literal; **`2/47 = 4.3%`** cleanest without extra locator options (see [docs/corpus-findings.md](./corpus-findings.md)). **Every count is `<10%`.** | **Follow the `<10%` gate honestly: ship triage-only for v1.** Defer auto-fix (and AST guard / fix-PR mode) to v1.1/stretch.                |
| Headline product validation (Triage)                                                   | **Gap identified:** Phase 0 corpus measured diff-patchability, not triage accuracy on real failure traces.                                                                                                                | **Add a real Triage Eval Set (`30–50` labeled real failures across all verdicts) as a mandatory Phase 1 deliverable** before alpha launch. |
| Storyboard & claims audit (Step 0.4)                                                   | Updated for triage-only v1 in [README.md](../README.md) and [docs/launch-spec.md](./launch-spec.md); bogus `n = 19` fix benchmark promise removed.                                                                        | **Ready for Phase 1.**                                                                                                                     |

> **Important note on outdated Playwright docs:** Playwright's own `trace_system_guide.md` still documents trace format **`v8`** as "latest". Actual Playwright `1.63.0` emits **`v9`** and `1.64.0–1.66.1` emit **`v10`**. Relying on that doc without this spike would have broken network body loading completely.

---

## Answers to the 9 Spike Questions

### 1. Archive layout & per-version differences (all 3 versions empirically verified)

| Aspect                            | `1.57.0–1.62.x` (`version: 8`)                                     | `1.63.0` (`version: 9`)                                                                                 | `1.64.0–1.66.1` (`version: 10`)                                                      |
| :-------------------------------- | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------- |
| Trace files                       | `0-trace.*` (1st browser ctx), `1-trace.*` (2nd ctx), `test.trace` | `0-trace.*` (empty `APIRequestContext`, `browserName: ""`), `1-trace.*` (1st browser ctx), `test.trace` | Same as `v9` (`2-trace.*` empty APIRequestContext + `3-trace.*` for 2nd browser ctx) |
| `context-options.version`         | `8`                                                                | `9`                                                                                                     | `10`                                                                                 |
| Network body ref                  | `response.content._sha1` (relative to `resources/`)                | `response.content._file` (`"resources/<sha1>.<ext>"`)                                                   | `response.content._file` (`"resources/<sha1>.<ext>"`)                                |
| Request body ref                  | `request.postData._sha1`                                           | `request.postData._file`                                                                                | `request.postData._file`                                                             |
| Attachments / screencast / source | All flat under `resources/`                                        | Split into `attachments/`, `screencast/`, `src/`, `resources/`                                          | Same as `v9`                                                                         |
| Action IDs                        | Separate `callId` and `stepId`                                     | Separate `callId` and `stepId` (`hasStepId: true`)                                                      | `stepId` merged into `callId`                                                        |
| `frame-snapshot` phase            | `snapshotName`                                                     | `phase` (`before` / `action` / `after`)                                                                 | Same as `v9`                                                                         |
| `event.pageError` location        | Missing (`params.error` only)                                      | Includes `params.location`                                                                              | Includes `params.location`                                                           |
| API request flag                  | `_apiRequest`                                                      | `_apiRequestRef`                                                                                        | `_apiRequestRef`                                                                     |

**Multi-context & popups:**

- Popups opened via `window.open()` stay inside the **same** browser context trace file (`pageId` distinguishes them).
- A second `browser.newContext()` adds a new ordinal (`1-trace.*` in `v8`; `2-trace.*` empty + `3-trace.*` browser context in `v9`/`v10`).
- **Extractor rule:** iterate all `/^\d+-trace\.trace$/`, ignore empty `APIRequestContext` traces (`browserName === ""` with no network entries), parse `test.trace` (`origin: "testRunner"`), and normalize both `_file` and `_sha1` (`resources/${_sha1}`).

### 2. Time bases (`monotonicTime` ↔ wall-clock `step.startTime`)

Verified empirically via `ctx.wallTime + (event.startTime - ctx.monotonicTime)` against reporter `step.startTime.getTime()`:

| Version          | Scenario               | Trace file                     | `mappedWall - step.startTimeMs` |
| :--------------- | :--------------------- | :----------------------------- | :------------------------------ |
| `1.66.1` (`v10`) | `graphql-200-errors`   | `1-trace.trace` / `test.trace` | **`+1.4 ms`** / **`+0.7 ms`**   |
| `1.66.1` (`v10`) | `renamed-button-clean` | `1-trace.trace` / `test.trace` | **`+0.7 ms`** / **`+0.1 ms`**   |
| `1.63.0` (`v9`)  | `graphql-200-errors`   | `1-trace.trace` / `test.trace` | **`+0.5 ms`** / **`-0.8 ms`**   |
| `1.57.0` (`v8`)  | `graphql-200-errors`   | `0-trace.trace` / `test.trace` | **`+0.7 ms`** / **`-0.3 ms`**   |
| `1.57.0` (`v8`)  | `renamed-button-clean` | `0-trace.trace` / `test.trace` | **`-0.7 ms`** / **`-0.7 ms`**   |

Mapping accuracy is **sub-2 ms across all three versions**. Always anchor each event to its **owning context's** `context-options` pair (`wallTime`, `monotonicTime`).

### 3. Network capture, truncation limits, RSC Flight & aborted requests

- **Fetch/XHR response bodies:** Present verbatim across `v8`, `v9`, and `v10` (verified GraphQL `200` with `errors: []` and non-empty `errors[]`).
- **Actual truncation/size limit:** **No truncation observed up to 12 MB** (`500 KB`, `1.2 MB`, `3 MB`, `6 MB`, and `11,999,988` bytes all stored intact with `END_MARKER` and closing `}` on both `1.57.0` and `1.66.1`). Confirmed in Playwright's `_storeResponseContent`: `"attach"` mode writes the full buffer uncapped.
  - **Zip-bomb consequence:** `binary-and-large-json` compressed **`252 KB` → `>21 MB`** uncompressed JSON. Phase 1 extractor **must** enforce entry-count, per-entry uncompressed size, and cumulative uncompressed byte caps before inflating resource blobs.
- **Critical `text/x-component` (Next.js RSC Flight) landmine:** Stored intact across `v8`, `v9`, and `v10` (`169 bytes`, full `1:E{"digest":...}` frame) — **with the `.htc` file extension** (`resources/<sha1>.htc`).
  - **Extractor rule:** **Never** filter `resources/*` by file extension. Do a two-pass read: parse `*.network` first, select textual `mimeType`s (`application/json`, `text/*`, etc.), and inflate only those referenced keys within size caps.
- **Aborted & dropped requests:**
  - Client `AbortController.abort()`: `status: -1`, `mimeType: "x-unknown"`, `content.size: -1`, `_failureText: "net::ERR_ABORTED"`, no body file.
  - Mid-response socket drop: `status: 200`, `content.size: -1`, `_failureText: "net::ERR_CONTENT_LENGTH_MISMATCH"`, no body file, plus a `console.error`.
- **Plaintext secrets confirmed:** `Authorization: Bearer CANARY_JWT.aaa.bbb` and `Set-Cookie: session=CANARY_SECRET_SESSION; HttpOnly` appear in plaintext in `*-trace.network`. Pre-persistence redaction is mandatory.
- **Duplicate `500` console error:** HTTP `500` responses also trigger Chrome's `"Failed to load resource: the server responded with a status of 500"`. Stage 2 should correlate/deduplicate those.

### 4. Console & `pageerror`

- `type: "console"` with `messageType`, `pageId`, `time`, `text`, and `location: { url, lineNumber, columnNumber }`.
- Uncaught exceptions arrive as `type: "event"`, `method: "pageError"` (camelCase) with nested `params.error.error.{ name, message, stack }` (plus `params.location` in `v9`/`v10`).

### 5. DOM context & earlier baseline snapshot (`frame-snapshot`)

- All three versions emit `frame-snapshot` events with Playwright's compact JSON array `html` tree.
- In `renamed-button-with-boundary-collapse`, snapshots capture both the initial full DOM and the post-click collapsed DOM (`Something went wrong` + `Retry`).
- **Gotcha:** Later snapshots use **delta back-references** `[[deltaIndex, nodeIndex]]` into `snapshots[currentIndex - deltaIndex]`. Phase 1 must mirror Playwright's exact flattening order and test it on `v8`, `v9`, and `v10` boundary-collapse fixtures.

### 6. `error-context.md` attachment (opportunistic accelerator, NOT sole source)

- Attached automatically on failure (`error-context`, `text/markdown`) across `1.57.0`, `1.63.0`, and `1.66.1` with a YAML ARIA snapshot of the failing page (including failing popups).
- **Coupling risk:** `error-context.md` is an undocumented, AI-oriented attachment that **already changed layout across tested versions**:
  - `1.57.0`: bare `# Page snapshot\n```yaml...```` only.
  - `1.63.0` & `1.66.1`: `# Instructions` + `# Test info` + `# Error details` + `# Page snapshot\n```yaml...```` on click timeouts, OR a bare ` ```yaml `block directly under`# Error details`(no`# Page snapshot`heading) on`expect(locator).toBeVisible()` failures!
- **Design rule:** Treat `error-context.md` strictly as an **opportunistic accelerator behind a defensive parser**, and keep `frame-snapshot` decoding from `trace.zip` as the **guaranteed fallback** (for both failure DOM and earlier baseline collapse checks).

### 7. Reporter data in `onTestEnd` & `retain-on-failure`

- `result.steps` (with `location: { file, line, column }`, `startTime`, `duration`, `error`), `result.attachments`, `result.retry`, and `result.errors[]` are all present in `onTestEnd`.
- `trace: 'retain-on-failure'` with `retries: 1` retained separate traces, screenshots, and `error-context.md` for **both `retry=0` and `retry=1`**.
- Multi-page tests (`popup-multi-context`) emit multiple `screenshot` attachments — always filter attachments safely by `name` and `contentType`.

### 8. Truncated / corrupt / timed-out traces (including missing central directory!)

- **Normal test timeout** (`test.setTimeout(2500)`): clean ZIP, `badLines = 0`, `1` dangling `callId` in context trace (`befores = 4, afters = 3`), `2` error events in `test.trace`.
- **Mid-line JSONL truncation:** cutting 17 bytes off `1-trace.trace` recovered `21/21` valid lines and skipped `1` corrupt trailing line.
- **Truncated ZIP (missing Central Directory / EOCD, e.g. `SIGKILL` mid-write):** Tested empirically on an original raw Playwright `1.66.1` `trace.zip` chopped at 70% (`corrupt-truncated-no-eocd.zip`):
  - **`fflate.unzipSync` THROWS** `invalid zip data` (`code: 13`) and recovers `0` entries!
  - **Streaming `fflate.Unzip` (with `UnzipInflate`) SALVAGED** `test.trace` (`6,964 B`), `1-trace.trace` (`6,645 B`), `1-trace.network` (`7,402 B`), `attachments/*`, and `src/*` from the local headers before throwing at the truncated tail!
  - **0-byte and random-garbage files:** `unzipSync` throws `code: 13`; streaming `Unzip` recovers `0` entries without crashing.
- **Extractor design:** Try `unzipSync` (with caps) first; on `code: 13` fall back to capped streaming `Unzip` inside `try/catch` to salvage partial `.trace`/`.network` entries; if nothing is salvaged, emit `source: 'error-only'` with a clear warning and **never** throw out of the reporter.

### 9. Parse speed & memory (`fflate`, pure JS)

| Test                                                                                  | Real or Synthetic                | Compressed   | Uncompressed | Time                | Memory                                 |
| :------------------------------------------------------------------------------------ | :------------------------------- | :----------- | :----------- | :------------------ | :------------------------------------- |
| Playwright `1.66.1` typical failure                                                   | Real                             | `36–43 KB`   | small        | **`1.1–4.2 ms`**    | negligible                             |
| Playwright `1.57.0` typical failure                                                   | Real                             | `23–37 KB`   | small        | **`0.8–4.7 ms`**    | negligible                             |
| Playwright `1.66.1` / `1.57.0` `binary-and-large-json` (all entries incl. 12 MB JSON) | Real                             | `245–252 KB` | `>21 MB`     | **`69.5–109.5 ms`** | low                                    |
| 48 MB level-0 trace (unzip ALL + parse 5,048 events)                                  | **Synthetic** (`bench-50mb.mjs`) | `48.1 MB`    | `48.0 MB`    | **`30.2 ms`**       | `rssDelta = 59.8 MB`, `heap = 10.3 MB` |
| 48 MB level-0 trace (selective filter skipping `.bin`)                                | **Synthetic** (`bench-50mb.mjs`) | `48.1 MB`    | `48.0 MB`    | **`16.3 ms`**       | `heap = 10.0 MB`                       |
| 50 MB level-1 JSON-heavy trace (`.trace`+`.network` only)                             | **Synthetic** (`bench-50mb.mjs`) | `0.13 MB`    | `~50 MB`     | **`28.3 ms`**       | low                                    |

_(Note: 48–50 MB tests are synthetic; real-world heavy traces with large DOM snapshots will be benchmarked during Phase 1 dogfooding.)_

---

## Implications Carried Into Phase 1

1. **Support floor:** Playwright **`>= 1.57.0` (`v8–v10`)**, tested across all 3 versions (`packages/core/test/fixtures/golden/`). Verify **Node 20** explicitly in Phase 1.1 CI.
2. **Use `pnpm` workspaces** (strict `node_modules` isolation enforces `@healgate/reporter`'s tiny-install invariant; store pointed at `/Volumes/T7/.pnpm-store`; end-user cold-run smoke tests still run with `npm` / `npx`).
3. **Two-pass `fflate` extraction + streaming fallback:** parse `*.network` first to locate textual bodies by MIME type (never by extension — `.htc`!), enforce entry & byte caps, and fall back to streaming `fflate.Unzip` when `unzipSync` throws `code: 13` on truncated ZIPs.
4. **Defensive `error-context.md` parsing with `frame-snapshot` fallback** (never depend solely on `error-context.md`).
5. **Mirror Playwright's exact `frame-snapshot` delta back-reference flattening** for baseline DOM collapse detection.
6. **Build a real Triage Eval Set (`30–50` labeled failures)** in Phase 1 so our headline product has real accuracy measurements.
