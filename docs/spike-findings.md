# Phase 0 — Trace Feasibility Spike Findings (`docs/spike-findings.md`)

> **Date:** 2026-12-27 · **Node.js:** `v25.0.0` · **OS:** macOS (arm64)
> **Playwright versions tested:** `1.57.0` (released `2025-11-25`, trace format **`v8`**) and `1.66.1` (current stable, released `2026-12-17`, trace format **`v10`**).
> **Golden fixtures:** [packages/core/test/fixtures/golden/](../packages/core/test/fixtures/golden/) (12 anonymized `.zip` traces, ~165 KB total, 0 PII leaks; synthetic secret canaries `CANARY_JWT.aaa.bbb` and `CANARY_SECRET_SESSION` kept intentionally for redaction tests).

## Phase 0 Decision Gate (Step 0.5 — Signed Off 2026-12-27)

**Overall outcome:** **GO — proceed to Phase 1 (Triage Vertical Slice)** with **triage as the headline product** and **deterministic auto-fix kept narrow & secondary**.

| Step 0.5 Criterion | Measured Result | Final Decision |
| :-- | :-- | :-- |
| Traces yield network bodies, console, `pageerror`, and snapshots on the version floor? | **Yes — on both `1.57.0` (`v8`) and `1.66.1` (`v10`).** | **Keep opt-in fixture deferred.** `trace: 'retain-on-failure'` + `error-context.md` is sufficient. |
| Parser version-variant complexity (`≤ ~3` variants?) | **Yes — 3 format versions (`v8`, `v9`, `v10`)** across ~13 months; diffs are small and documented in Playwright's `TraceModernizer`. | **Support floor: Playwright `>= 1.57.0` (`v8–v10`).** Earlier versions (`1.4x–1.56`) are out of v1 scope. |
| In-scope drift share (`LITERAL_RENAME` + `I18N_RENAME`, Step 0.3) | **`5/47 = 10.6%`** relaxed (`95% Wilson CI: 4.6%–22.6%`); **`3/47 = 6.4%`** strict (`95% Wilson CI: 2.2%–17.2%`) — see [docs/corpus-findings.md](./corpus-findings.md). | **Position `triage` as the headline, auto-fix as secondary.** Keep v1 auto-fix strictly deterministic literal swaps. Queue **ARIA role swaps (`14.9%`, `7/47`)** and **value-assertion literals (`14.9%`, `7/47`)** ahead of any LLM work in v1.1. |
| Storyboard & claims audit (Step 0.4) | Completed in [README.md](../README.md) and [docs/launch-spec.md](./launch-spec.md); overbroad claims cut/qualified. | **Ready for Phase 1.** |

> **Important note on outdated docs:** Playwright's own `trace_system_guide.md` still documents trace format **`v8`** as "latest". Actual Playwright `1.66.1` emits **`v10`**. Relying on that doc without this spike would have broken network body loading completely.

---

## Answers to the 9 Spike Questions

### 1. Archive layout & per-version differences

| Aspect | Playwright `1.57.0` (`version: 8`) | Playwright `1.66.1` (`version: 10`) |
| :-- | :-- | :-- |
| Trace files | `0-trace.{trace,network,stacks}`, `1-trace.*` (2nd context), `test.trace` | `0-trace.*` (empty `APIRequestContext`, `browserName: ""`), `1-trace.*` (1st browser context), `2-trace.*` (empty `APIRequestContext`), `3-trace.*` (2nd browser context), `test.trace` |
| `context-options.version` | `8` | `10` |
| Network body ref | `response.content._sha1` (filename relative to `resources/`, e.g. `<sha1>.json`) | `response.content._file` (full archive path, e.g. `resources/<sha1>.json`) |
| Request body ref | `request.postData._sha1` | `request.postData._file` |
| Attachments / screencast / source | All flat under `resources/` (`resources/page@*.jpeg`, `resources/src@*.txt`, `resources/<sha1>`) | Split into `attachments/<sha1>`, `screencast/page@<id>-<wall>.jpeg`, `src/<sha1>.mjs`, `resources/<sha1>.<ext>` |
| Action IDs | Separate `callId` and `stepId` | `stepId` merged into `callId` (`v9 → v10`) |
| `frame-snapshot` phase | `snapshotName` | `phase` (`before` / `action` / `after`) (`v8 → v9`) |
| `event.pageError` location | Missing (`params.error` only) | Includes `params.location` (`url`, `line`, `column`) |
| API request flag | `_apiRequest` | `_apiRequestRef` (`v8 → v9`) |

**Multi-context & popups (both versions):**
- Popups opened via `window.open()` stay inside the **same** browser context trace file (`pageId` distinguishes them).
- A second `browser.newContext()` adds a new ordinal (`1-trace.*` in `v8`; `2-trace.*` empty APIRequestContext + `3-trace.*` browser context in `v10`).
- **Extractor rule:** iterate all `*.trace` entries matching `/^\d+-trace\.trace$/`, skip entries whose `context-options` has `browserName === ""` (unless API-request entries are ever needed), and also parse `test.trace` (`origin: "testRunner"`) for test-runner steps and `error` events. Handle **both** `_file` and `_sha1` refs (normalizing `_sha1` → `resources/${_sha1}`).

### 2. Time bases (`monotonicTime` ↔ wall-clock `step.startTime`)

Verified empirically on real failing steps (mapping `ctx.wallTime + (event.startTime - ctx.monotonicTime)` and comparing against `reporter` `step.startTime.getTime()`):

| Version | Scenario | Trace file | `mappedWall - step.startTimeMs` |
| :-- | :-- | :-- | :-- |
| `1.66.1` (`v10`) | `graphql-200-errors` | `1-trace.trace` | **`+1.4 ms`** |
| `1.66.1` (`v10`) | `graphql-200-errors` | `test.trace` | **`+0.7 ms`** |
| `1.66.1` (`v10`) | `renamed-button-clean` | `1-trace.trace` | **`+0.7 ms`** |
| `1.66.1` (`v10`) | `renamed-button-clean` | `test.trace` | **`+0.1 ms`** |
| `1.57.0` (`v8`) | `graphql-200-errors` | `0-trace.trace` | **`+0.7 ms`** |
| `1.57.0` (`v8`) | `graphql-200-errors` | `test.trace` | **`-0.3 ms`** |
| `1.57.0` (`v8`) | `renamed-button-clean` | `0-trace.trace` | **`-0.7 ms`** |
| `1.57.0` (`v8`) | `renamed-button-clean` | `test.trace` | **`-0.7 ms`** |

- Every `context-options` event carries both `wallTime` and `monotonicTime`, and every `frame-snapshot` also carries both `timestamp` and `wallTime`.
- Mapping accuracy is **sub-2 ms** across both versions, so the `[failingStep.start - 5000ms, failingStep.end + 1000ms]` window is completely reliable.
- Remember each context ordinal (`0-`, `1-`, `3-`, `test.trace`) has its own `context-options` anchor — use the owning context's pair when mapping its network/console/pageerror timestamps.

### 3. Network capture, truncation limits, RSC Flight & aborted requests

- **Fetch/XHR response bodies:** Present in both `1.57.0` and `1.66.1` (stored as archive entries referenced by `_sha1` / `_file`). Verified GraphQL `200` with `errors: []` and non-empty `errors[]` bodies both captured verbatim.
- **Actual truncation/size limit:** **No truncation observed up to 12 MB** on both `1.57.0` and `1.66.1`! All five JSON responses (`500 KB`, `1.2 MB`, `3 MB`, `6 MB`, `12 MB` / `11,999,988 bytes`) were stored completely intact with `END_MARKER` and closing `}` present. Confirmed in `1.66.1` `playwright-core/lib/coreBundle.js` (`_storeResponseContent`): in `"attach"` mode it writes the full response buffer with no size cap.
  - **Security consequence:** `binary-and-large-json` compressed **`252 KB` → `>21 MB`** uncompressed JSON! Our extractor **must** enforce per-entry uncompressed size caps, total uncompressed byte caps, and skip non-textual MIME types **before** reading resource blobs.
- **Critical `text/x-component` (Next.js RSC Flight) landmine:** Both `1.57.0` and `1.66.1` store `text/x-component` response bodies cleanly (`169 bytes`, full `E{"digest":...}` frame preserved) — **but with the `.htc` file extension** (`resources/<sha1>.htc`).
  - **Extractor rule:** **Never** filter `resources/*` by file extension allowlist (`.json`/`.txt`/`.html`). Always do a two-pass read: parse `*.network` first, select entries whose `mimeType` is textual (`application/json`, `text/*`, etc.), and extract only those exact `_file`/`_sha1` archive keys (with size caps).
- **Aborted & dropped requests (both versions):**
  - Client `AbortController.abort()`: `response.status = -1`, `mimeType = "x-unknown"`, `content.size = -1`, `_failureText = "net::ERR_ABORTED"`, no body file.
  - Socket drop mid-response: `response.status = 200`, `content.size = -1`, `_failureText = "net::ERR_CONTENT_LENGTH_MISMATCH"`, no body file, plus a `console.error` `"Failed to load resource: net::ERR_CONTENT_LENGTH_MISMATCH"`.
- **Plaintext secrets confirmed:** Both `Authorization: Bearer CANARY_JWT.aaa.bbb` (request header) and `Set-Cookie: session=CANARY_SECRET_SESSION; HttpOnly` (response header) appear in plaintext inside `*-trace.network`. Pre-persistence secret redaction in `core` is mandatory.
- **Note on `status: 500`:** Also emits a matching `console.error` (`"Failed to load resource: the server responded with a status of 500 (Internal Server Error)"`). Stage 2 should deduplicate/correlate those so one `500` doesn't look like two unrelated bugs.

### 4. Console & `pageerror`

Both `1.57.0` and `1.66.1` capture:
- `type: "console"` with `messageType` (`warning`, `error`, etc.), `pageId`, `time` (monotonic), `text`, and `location: { url, lineNumber, columnNumber }`.
- Uncaught errors as `type: "event"`, `method: "pageError"` (camelCase!) with `pageId`, `time`, and `params.error.error.{ name, message, stack }` (note the nested `.error.error` shape!). `1.66.1` additionally includes `params.location`.

### 5. DOM context & earlier baseline snapshot (`frame-snapshot`)

- Both `1.57.0` and `1.66.1` emit `frame-snapshot` events containing `callId`, `frameUrl`, `isMainFrame`, `timestamp`, `wallTime`, and `html` (Playwright's compact JSON array tree).
- In `renamed-button-with-boundary-collapse`, the sequence captures **both** the initial full DOM (`snap[1]`/`snap[5]`, containing `Checkout`, `Total: $49`, `Create Project`, etc.) **and** the post-click collapsed DOM (`snap[7]`: `["MAIN",{"id":"app"},["H2",{},"Something went wrong"],["BUTTON",{},"Retry"]]`).
- **Gotcha:** Subsequent snapshots use **delta back-references** `[[deltaIndex, nodeIndex]]` pointing into `snapshots[currentIndex - deltaIndex]` (not absolute indices!). In Phase 1, mirror Playwright's exact flattening cache semantics (with unit tests against both `pw1.66-v10-boundary-collapse.zip` and `pw1.57-v8-boundary-collapse.zip`) — do **not** treat a raw `[[2,6]]` node as a 1-node DOM collapse!

### 6. Automatic `error-context.md` attachment

- **Yes — both `1.57.0` and `1.66.1` automatically attach `error-context` (`text/markdown`, via `attachment.path`) on every failed test** (even without configuring anything extra!).
- It contains a clean, already-rendered **YAML ARIA snapshot** of the failing page (including the failing **popup** page in `popup-multi-context`!).
- **Format variation caught:**
  - On locator click timeouts, YAML appears under `# Page snapshot\n\n```yaml\n...\n````.
  - On `expect(locator).toBeVisible()` failures (e.g. `popup-multi-context`), the YAML block appears **directly under `# Error details`** with no `# Page snapshot` heading!
- **Design win:** Use `error-context.md`'s YAML ARIA snapshot as the **primary failure-time accessibility snapshot** (saves us from writing a full HTML→ARIA converter in v1!), and use `frame-snapshot` delta decoding strictly for the **earlier baseline snapshot** (to detect DOM collapse for the Error Boundary heuristic). Note that `error-context.md` also embeds `# Test source`, so treat it as untrusted/redactable text too.

### 7. Reporter data in `onTestEnd` & `retain-on-failure`

Confirmed on both `1.57.0` and `1.66.1`:
- `result.steps` is populated with recursive steps, `startTime` (`Date`), `duration`, `error`, and exact `location: { file, line, column }` (e.g. `spike.spec.mjs:8:62`, `spike.spec.mjs:34:54`).
- `result.attachments` includes `screenshot`, `error-context`, and `trace` (`application/zip`) with `path` present on disk.
- `result.retry` and `result.errors[]` are present on every attempt.
- **`trace: 'retain-on-failure'` with `retries: 1` kept separate `trace.zip`, `screenshot`, and `error-context.md` files for BOTH `retry=0` AND `retry=1`** (all 20 attempts recorded across 10 failing tests).
- Minor note: `popup-multi-context` emitted **3** screenshot attachments (one per open page/context). Always match attachments by `name` / `contentType` cleanly.

### 8. Truncated / corrupt / timed-out traces

- Real test timeout (`test-timeout-mid-flush`, `test.setTimeout(2500)`): **clean zip, `badLines = 0`** on both `1.57.0` and `1.66.1`. The context trace had `1` dangling `callId` (`befores = 4, afters = 3`, `lastEventType = "screencast-frame"`); `test.trace` had `2` `error` events (`Test timeout of 2500ms exceeded.`).
- Simulated mid-line truncation (cut last 17 bytes off `1-trace.trace`): line-by-line tolerant JSONL parsing recovered `21/21` valid events and skipped `1` corrupt trailing line cleanly.
- Phase 1 extractor must tolerate dangling `callId`s, truncated trailing JSONL lines, and corrupt/unreadable ZIP archives without ever throwing out of the reporter.

### 9. Parse speed & memory (`fflate`, pure JS)

| Test | Compressed | Uncompressed | Time | Memory |
| :-- | :-- | :-- | :-- | :-- |
| Real `1.66.1` typical failure trace | `36–43 KB` | small | **`1.1–4.2 ms`** | negligible |
| Real `1.57.0` typical failure trace | `23–37 KB` | small | **`0.8–4.7 ms`** | negligible |
| Real `1.66.1` `binary-and-large-json` (all entries incl. 12 MB JSON) | `252 KB` | `>21 MB` | **`109.5 ms`** | low |
| Real `1.57.0` `binary-and-large-json` (all entries incl. 12 MB JSON) | `245 KB` | `>21 MB` | **`69.5 ms`** | low |
| Synthetic 48 MB trace (level 0, unzip ALL + parse 5,048 events) | `48.1 MB` | `48.0 MB` | **`30.2 ms`** | `rssDelta = 59.8 MB`, `heap = 10.3 MB` |
| Synthetic 48 MB trace (level 0, selective filter skipping `.bin`) | `48.1 MB` | `48.0 MB` | **`16.3 ms`** | `heap = 10.0 MB` |
| Synthetic 50 MB JSON-heavy trace (level 1, `.trace`+`.network` only) | `0.13 MB` | `~50 MB` | **`28.3 ms`** | low |

All well under the `<250 ms` target. Two-pass selective extraction with `fflate` (`.trace` + `.network` first, then only referenced textual network bodies within size caps) stays fast and bounds memory safely.

---

## Implications for Phase 1 Plan (Updates to Carry Into Implementation)

1. **Set support floor to Playwright `>= 1.57.0` (`v8–v10`)** in `packages/core` and docs.
2. **Support both `_file` (`v9`/`v10`) and `_sha1` (`v8`)** when reading network response/request body refs.
3. **Never filter `resources/*` by extension** (`text/x-component` is saved as `.htc`!).
4. **Use `error-context.md` YAML snapshot as primary failure-time DOM/ARIA context**, handling both `# Page snapshot` and bare YAML block variants.
5. **Mirror Playwright's exact `frame-snapshot` delta back-reference flattening** for baseline-vs-failure DOM collapse checks.
6. **Enforce zip-bomb / decompression caps** (entry count, per-entry uncompressed size, total uncompressed bytes) because Playwright stores full multi-MB JSON bodies without truncation.
7. **Handle `pageError` nested shape** (`params.error.error`) and empty `APIRequestContext` traces (`browserName: ""`).
8. **Deduplicate `500` network error + Chrome's automatic `Failed to load resource: ... 500` console error.**
