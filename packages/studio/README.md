# @healgate/studio

Local-first AI QA Studio package powering `healgate init`, `healgate create`, `healgate run`, `healgate rewrite`, and `healgate studio`.

- **Create once (BYOK AI):** describe tests in plain English with your own OpenAI, Anthropic, or Google Gemini key → explores your live app via ARIA snapshots → compiles standard `tests/*.spec.ts` files.
- **Run forever at $0 tokens:** plain Playwright execution with automatic `healgate` Pre-Heal Gate failure triage (`APP_ERROR` blocked, `UI_DRIFT` 1-click $0 apply with atomic rollback).
- **Local Web Studio (`http://localhost:4100`):** bound strictly to `127.0.0.1` with masked `.healgate/.env.local` (`0600`) key storage.

See the main [healgate README](https://github.com/ProMehedi/healgate#readme) for full usage.
