# Third-Party Notices — `evals/triage-corpus/`

This triage evaluation corpus records anonymized Playwright failure traces and small unified diff excerpts reproduced against the following open-source projects (all MIT-licensed):

| Repository                                                                                          | License | Commit SHA     | Framework                            | Cases |
| :-------------------------------------------------------------------------------------------------- | :------ | :------------- | :----------------------------------- | ----: |
| [tastejs/todomvc](https://github.com/tastejs/todomvc)                                               | MIT     | `ff43b02e59df` | React 18 (.jsx)                      |     7 |
| [cypress-io/cypress-example-kitchensink](https://github.com/cypress-io/cypress-example-kitchensink) | MIT     | `96a94839d14f` | HTML/Bootstrap/jQuery (.html)        |     7 |
| [antfu-collective/vitesse-lite](https://github.com/antfu-collective/vitesse-lite)                   | MIT     | `0b352977755e` | Vue 3 + Vite (.vue)                  |     7 |
| [mutoe/vue3-realworld-example-app](https://github.com/mutoe/vue3-realworld-example-app)             | MIT     | `741c215ef0f6` | Vue 3 + Pinia + Vue Router (.vue)    |     7 |
| [sveltejs/realworld](https://github.com/sveltejs/realworld)                                         | MIT     | `df796708040f` | SvelteKit (.svelte)                  |     7 |
| [shadcn-ui/next-template](https://github.com/shadcn-ui/next-template)                               | MIT     | `d117bd0fd897` | Next.js App Router + Radix UI (.tsx) |     7 |

All traces were recorded locally using `@healgate/reporter`, scrubbed of local filesystem paths, and verified free of canary secrets (`0` leaks).
