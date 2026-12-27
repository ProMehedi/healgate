# healgate

Deterministic Playwright failure triage & pre-heal evidence gate CLI.

- **Try offline in `< 5 s`:** `npx healgate demo` (replays bundled golden traces — no API key, no browser download, no edits to your repo).
- **Zero LLM required in v1:** separates `APP_ERROR`, `VALUE_MISMATCH`, `FLAKE`, `UI_DRIFT`, and `UNKNOWN` using redacted `trace.zip` and `git diff` evidence with cited evidence IDs.
- **Zero native dependencies:** Node.js `>= 20`, Playwright `>= 1.57.0` (`v8–v10`).

## Usage

```bash
# Offline demo (no repo setup)
npx healgate demo

# Triage failures recorded by @healgate/reporter
npx healgate triage
npx healgate triage --explain
npx healgate triage --json
```

Full documentation, benchmarks, and GitHub Action setup: [github.com/ProMehedi/healgate](https://github.com/ProMehedi/healgate).

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
