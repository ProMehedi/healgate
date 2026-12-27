# Synthetic Dev Set (`evals/dev-set/`)

> **Regression suite ONLY — NEVER quote scores from this directory as a benchmark.**
> Headline v1 triage metrics come from the real-world Triage Eval Set (`evals/triage-corpus/`, Step 1.9).

This suite boots a tiny 3-origin local HTTP app (`app.mjs`: UI origin + split-origin REST/GraphQL/RSC API + noisy third-party collector), runs 20 real Playwright specs through the built `@healgate/reporter` (in both ESM and CJS configs), verifies secret canary redaction on disk, and asserts every expected Stage 1–3 deterministic verdict.

## Running

```bash
pnpm build
node evals/runner.ts
```

## Scenarios (`20`)

- **`APP_ERROR` (`7`):** GraphQL HTTP `200` `errors[]`, RSC Flight (`text/x-component` `.htc`) error, Error Boundary DOM collapse + Retry fallback, unexpected API `403` hiding Delete, split-origin HTTP `500`, uncaught `pageerror`, deleted `"Proceed to Checkout"` (`DELETED_ONLY`).
- **`VALUE_MISMATCH` (`1`):** wrong total (`$49` vs `$59`) with clean signals.
- **`UI_DRIFT` (`7`):** TSX button rename, `en.json` i18n rename (confirmed in UI), `expect(...).toBeVisible()` rename, rename + noisy 3rd-party `500`, rename + benign logged-out `401 /api/me` redirect to `/login`, rename + GraphQL `errors: []`, rename + intentional negative-validation GraphQL error.
- **`FLAKE` (`1`):** one-off delay passing on retry (`retries: 1`).
- **`UNKNOWN` (`3`):** no diff with two plausible buttons, feature-flag conditional gate, `Delete Account` absent while `Cancel` exists nearby (never maps to `Cancel`).
- **`APP_ERROR` Security (`1`):** prompt-injection text in DOM, console, API response, and diff alongside a real HTTP `500` + secret canaries.
