# Golden Trace Fixtures (`packages/core/test/fixtures/golden/`)

Anonymized, minimal Playwright `trace.zip` fixtures recorded via [scripts/spike/](../../../../scripts/spike/README.md) across all three supported trace format versions (`v8`, `v9`, `v10`), plus one truncated-ZIP corruption fixture.

## Matrix (`20` files)

| Scenario | `1.57.0` (`v8`) | `1.63.0` (`v9`) | `1.66.1` (`v10`) |
| :-- | :-- | :-- | :-- |
| GraphQL HTTP `200` with `errors[]` (+ `errors: []`) | `pw1.57-v8-graphql-200-errors.zip` | `pw1.63-v9-graphql-200-errors.zip` | `pw1.66-v10-graphql-200-errors.zip` |
| RSC Flight (`text/x-component`, saved as `.htc`) error | `pw1.57-v8-rsc-flight-error.zip` | `pw1.63-v9-rsc-flight-error.zip` | `pw1.66-v10-rsc-flight-error.zip` |
| DOM collapse + Error Boundary console error | `pw1.57-v8-boundary-collapse.zip` | `pw1.63-v9-boundary-collapse.zip` | `pw1.66-v10-boundary-collapse.zip` |
| Second-origin HTTP `500` | `pw1.57-v8-second-origin-500.zip` | — | `pw1.66-v10-second-origin-500.zip` |
| Uncaught `pageerror` + `console.error` / `warn` | `pw1.57-v8-pageerror-and-console.zip` | — | `pw1.66-v10-pageerror-and-console.zip` |
| Clean renamed-button timeout | `pw1.57-v8-renamed-button-clean.zip` | — | `pw1.66-v10-renamed-button-clean.zip` |
| Aborted (`ERR_ABORTED`) + socket-drop requests | `pw1.57-v8-aborted-request.zip` | — | `pw1.66-v10-aborted-request.zip` |
| Popup + second `browser.newContext()` | `pw1.57-v8-popup-multi-context.zip` | — | `pw1.66-v10-popup-multi-context.zip` |
| Truncated ZIP (70% prefix, missing central directory / EOCD) | — | — | `corrupt-truncated-no-eocd.zip` |

## Anonymization Rules

- Local machine paths scrubbed to `/repo/spike/...`; usernames replaced (`0` PII leaks verified).
- Binary screencast JPEGs and PNG screenshots stripped to keep fixtures small (`~9–23 KB` each).
- Synthetic secret canaries (`CANARY_JWT.aaa.bbb`, `CANARY_SECRET_SESSION`, `CANARY_API_TOKEN_999`) are **intentionally preserved** in network headers/bodies for Phase 1 redactor tests.
