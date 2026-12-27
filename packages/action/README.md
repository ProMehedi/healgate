# healgate GitHub Action (Comment-Only v1)

Posts a single, upserted (`<!-- gatekeeper-report -->`), redacted Playwright failure triage comment on pull requests and writes a matching Job Step Summary (`$GITHUB_STEP_SUMMARY`).

- **Runtime:** `node24` (self-contained bundle; no `npm install` step required).
- **Minimal permissions (v1):** `contents: read` and `pull-requests: write` only — v1 **never** writes to your repository or opens code-modifying PRs.

> [!CAUTION]
> **Never use `pull_request_target` with secrets on fork pull requests.**
> Use the standard `pull_request` trigger. On fork PRs where `GITHUB_TOKEN` is read-only, `healgate` detects HTTP `403`, logs a non-fatal warning, and writes the full redacted report to the Job Step Summary instead of failing the workflow.

---

## Single-Job Workflow

Always use `id: pw` + `continue-on-error: true` + **`if: steps.pw.outcome == 'failure'`**.
Do **not** use `if: failure()` with `continue-on-error: true` — GitHub Actions treats a `continue-on-error` step as a green job outcome, so `if: failure()` will never run.

```yaml
name: E2E Tests

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  e2e:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0 # Required for git diff correlation (shallow clones fall back to UNKNOWN)

      - uses: actions/setup-node@v6
        with:
          node-version: 22

      - run: npm ci
      - run: npx playwright install --with-deps chromium

      - id: pw
        run: npx playwright test
        continue-on-error: true

      - if: steps.pw.outcome == 'failure'
        uses: ProMehedi/healgate@v0
        with:
          github-token: ${{ github.token }}

      # Preserve real CI failure exit status after triage posts the report
      - if: steps.pw.outcome == 'failure'
        run: exit 1
```

---

## Sharded Workflow (One Deduplicated PR Comment)

Run Playwright across shards, upload each shard's `.gatekeeper/` JSONL bundles, then aggregate all shards into **one** grouped PR comment in a downstream `needs: [e2e]` job (no running app required):

```yaml
name: E2E Tests (Sharded)

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  e2e:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        shard: [1, 2, 3, 4]
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: npm ci
      - run: npx playwright install --with-deps chromium

      - id: pw
        run: npx playwright test --shard=${{ matrix.shard }}/4
        continue-on-error: true

      - if: steps.pw.outcome == 'failure'
        uses: actions/upload-artifact@v4
        with:
          name: healgate-shard-${{ matrix.shard }}
          path: .gatekeeper/runs/*.jsonl
          include-hidden-files: true # required: .gatekeeper/ is a hidden directory
          if-no-files-found: ignore

      - if: steps.pw.outcome == 'failure'
        run: exit 1

  triage:
    if: always() && needs.e2e.result == 'failure'
    needs: [e2e]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0

      - uses: actions/download-artifact@v4
        with:
          pattern: healgate-shard-*
          path: .gatekeeper-shards

      - uses: ProMehedi/healgate/aggregate@v0
        with:
          github-token: ${{ github.token }}
          artifact-glob: ".gatekeeper-shards/**/*.jsonl"
```

---

## Inputs & Outputs

| Input           | Default                        | Description                                                                        |
| :-------------- | :----------------------------- | :--------------------------------------------------------------------------------- |
| `github-token`  | `${{ github.token }}`          | Token for PR comment upsert (`pull-requests: write`; fork-safe graceful fallback). |
| `base-ref`      | `''`                           | Explicit git base ref (auto-detected via `GITHUB_BASE_REF` merge-base if omitted). |
| `no-repro`      | `'false'` (`'true'` aggregate) | Skip Stage 1 isolated re-run when `retriesConfigured === 0`.                       |
| `config-path`   | `''`                           | Explicit path to `gatekeeper.config.{json,ts,mts,mjs,js}`.                         |
| `artifact-glob` | `''`                           | Glob matching shard `.jsonl` failure bundles to merge and cluster together.        |
| `store-dir`     | `'.gatekeeper'`                | Local bundle store directory when `artifact-glob` is empty.                        |
| `app-url`       | `''`                           | Optional URL to probe for reachability before Stage 1 isolated re-run.             |

| Output                 | Description                                             |
| :--------------------- | :------------------------------------------------------ |
| `verdict-summary`      | Short redacted summary (verdict counts & cluster count) |
| `app-errors-count`     | Count of `APP_ERROR` findings                           |
| `ui-drifts-count`      | Count of `UI_DRIFT` findings                            |
| `unknown-count`        | Count of `UNKNOWN` findings                             |
| `flakes-count`         | Count of `FLAKE` findings                               |
| `value-mismatch-count` | Count of `VALUE_MISMATCH` findings                      |
