# @healgate/reporter

Fail-safe, zero-native-dependency Playwright reporter for [healgate](https://github.com/ProMehedi/healgate).

- **Tiny install:** depends strictly on `fflate` (no `typescript`, no AI SDK, no Octokit, no native addons).
- **Zero tokens on normal runs:** fast-paths passing tests; extracts and redacts `trace.zip` signals only on failures/flaky retries into plain JSONL under `.gatekeeper/`.
- **Requirements:** Node.js `>= 20`, Playwright `>= 1.57.0` (trace format `v8–v10`), `trace: 'retain-on-failure'`.

## Usage

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  use: { trace: 'retain-on-failure' },
  reporter: [['html'], ['@healgate/reporter']],
});
```

Then triage failures deterministically with `npx healgate triage` (or post a comment-only PR report via `ProMehedi/healgate@v1`).

## License

MIT © 2026 [ProMehedi](https://promehedi.com)
