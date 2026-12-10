# Agent rules

Setup, checks and the rules for every change are in [CONTRIBUTING.md](CONTRIBUTING.md). Read it first. The short version:

- **Package manager:** Bun 1.4.5. Never add another lockfile.
- **Format and lint:** `bunx ultracite fix` (Biome) must end clean. `bunx ultracite check` only reports.
- **Types and tests:** `bun run check-types` and `bun test` in every package you changed; `bun run test` at the root before a merge.
- **Contract:** `packages/shared` holds every shared shape. Import through subpaths (`@alchemy/shared/plans`), no barrel files. New fields are optional or defaulted.
- **File length:** source files stay under 500 lines (`bun run lines:check`). Split by responsibility.
- **Code:** no `console.log`, `debugger` or `alert`; `unknown` over `any`; throw `Error` objects; poll with a deadline in tests, never assert after a fixed sleep.

## Browser support

- The Baseline target is **Baseline Widely available**. Newer features are fine behind feature detection with a working fallback.
- For HTML, CSS and browser JavaScript, follow Chrome's [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance) before writing a custom solution or adding a package.
- A text field that acts on Enter must ignore input-method keys: use `isImeComposing` from `apps/web/src/lib/ime.ts`.
