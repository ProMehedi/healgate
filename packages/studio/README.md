# @healgate/studio

Local-first AI QA Studio package powering `healgate init`, `healgate create`, `healgate run`, `healgate rewrite`, and `healgate studio`.

- **Create once (BYOK AI):** describe tests in plain English with your own OpenAI, Anthropic, Google Gemini, or DeepSeek key → explores your live app via ARIA snapshots → compiles standard `tests/*.spec.ts` files with a visual flow editor and $0 manual edits.
- **Run forever at $0 tokens:** plain Playwright execution with automatic `healgate` Pre-Heal Gate failure triage (`APP_ERROR` blocked, `UI_DRIFT` 1-click $0 apply with atomic rollback).
- **Multi-project Local Web Studio (`http://localhost:4100`):** switch between local repositories and live website URLs (`--url https://...`) in one dashboard, bound strictly to `127.0.0.1` with masked `.env.local` (`0600`) key storage.

See the main [healgate README](https://github.com/ProMehedi/healgate#readme) for full usage.
