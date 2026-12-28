# healgate

Local-first AI QA Studio & deterministic Playwright Pre-Heal Evidence Gate CLI.

- **Try offline in `< 5 s`:** `npx healgate demo` (replays bundled golden traces — no API key, no browser download, no edits to your repo).
- **Local AI QA Studio (`@healgate/studio`):** describe Playwright flows in plain English once using your own **OpenAI, Anthropic, Google Gemini, or DeepSeek** key → visually edit steps or code → run forever at **$0 tokens** across local repos and live website URLs.
- **Zero-LLM CI triage:** separates `APP_ERROR`, `VALUE_MISMATCH`, `FLAKE`, `UI_DRIFT`, and `UNKNOWN` using redacted `trace.zip` and `git diff` evidence with cited evidence IDs.
- **Tiny CI footprint:** zero native dependencies, Node.js `>= 20`, Playwright `>= 1.57.0` (`v8–v10`).

## Usage

```bash
# Offline demo (no repo setup)
npx healgate demo

# Launch the local QA Studio dashboard for any live website or local repo
npx healgate studio --url https://staging.your-app.com
npx healgate init && npx healgate studio

# CLI flow authoring & $0 runs
npx healgate create "Verify homepage heading and click Get Started"
npx healgate run

# Deterministic CI / local failure triage (zero LLM)
npx healgate triage
npx healgate triage --explain
npx healgate triage --json
```

Full documentation, benchmarks, and GitHub Action setup: [github.com/ProMehedi/healgate](https://github.com/ProMehedi/healgate).

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
