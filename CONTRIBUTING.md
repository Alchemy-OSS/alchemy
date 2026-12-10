# Contributing

Thanks for working on Alchemy Game Cloud. The project is open source under the
[GNU Affero General Public License v3.0](LICENSE), and pull requests from anyone
are welcome.

## License of your contribution

By opening a pull request you confirm that:

- you wrote the change yourself, or you have the right to submit it under the
  project's license;
- your contribution is licensed under `AGPL-3.0-only`, the same license as the
  project;
- you also grant A Major Pte. Ltd. a perpetual, worldwide, non-exclusive,
  royalty-free, irrevocable license to use, change, sublicense and distribute
  your contribution as part of the project under other license terms. This lets
  the project offer other licenses later without asking every contributor again.

Sign your commits off with `git commit -s` (the
[Developer Certificate of Origin](https://developercertificate.org)).

For a large change, open an issue first so we can agree on the approach before
you spend time on it.

## Setup

1. Install [Bun](https://bun.sh) **1.4.5** (the `packageManager` version).
2. `bun install && bun run setup` at the repository root. `setup` copies each
   app's `.env.example` to `.env` (never replacing one you have), generates
   `BETTER_AUTH_SECRET` and `WAKER_TOKEN`, downloads the `mongod` binary and
   runs `bun run env:generate`. Every app declares its variables in
   `.env.schema`.
3. `bun run dev:stack` runs MongoDB, a mail inbox (http://127.0.0.1:3999/), the
   API and the web app with the `local` provisioner, without Hetzner, Docker or
   Polar. In a second terminal, `bun run seed` creates demo accounts and a
   server.

See [README.md](README.md) and [ARCHITECTURE.md](ARCHITECTURE.md) for the layout.

## Before you open a pull request

Run, for every package you changed:

```bash
bunx ultracite fix          # format and lint (Biome); must end clean
bun run check-types         # or `bunx tsc --noEmit` in the package
bun test                    # in the package; keep every existing test green
```

`bun run coverage` runs every unit suite with coverage and compares it with the
committed floors; use it before larger changes while CI is unavailable.

Before a merge run `bun run test` at the root: every unit suite, with the
MongoDB-backed suites (server, e2e-stack) in full through their
`test:mongo` scripts. It fails if a Mongo suite skips any test, so it needs
a `mongod` (downloaded on first run) or `TEST_MONGO_URL`. See
[docs/testing.md](docs/testing.md) for every suite, the e2e stack and the
required CI checks. Tests must not assert after a fixed sleep: poll for the
condition with a deadline.

For `apps/fumadocs`, also run `bun run build`: the docs tables are generated from
`@alchemy/shared`, so a catalog change can break the docs build.

## Rules

- **Code standards:** follow [AGENTS.md](AGENTS.md) (Ultracite). No `console.log`,
  no `any` where `unknown` works, no barrel files.
- **The contract is `packages/shared`.** Import through subpaths
  (`@alchemy/shared/plans`). New fields must be optional or defaulted, and new enum
  values must not reach older native and extension builds that parse strictly (gate
  them, as `dtoForClient` does for plan ids). Agents in the field are older than the
  control plane: negotiate new abilities through `hello.features`.
- **Routes:** after changing a route or schema in `packages/shared/src/openapi.ts`,
  run `bun run --cwd apps/fumadocs generate:openapi` and commit the regenerated docs
  reference.
- **Prices:** never change a price in `packages/shared/src/plans.ts` or the Hetzner
  offer table in `packages/shared/src/hetzner-offers.ts` (which sets the US and
  Singapore prices) without running `bun scripts/check-unit-economics.ts` against
  live Hetzner prices. Every price on sale must keep at least a 10% margin, in
  every price zone.
- **Legal text:** a material change to the Terms, Privacy, Acceptable Use or Refund
  templates needs counsel's review and a bump of `LEGAL_VERSION` in
  `packages/shared/src/legal.ts`.
- **Docs:** user-visible behaviour changes need a docs update in
  `apps/fumadocs/content/docs` in the same pull request.
- **File length:** source files (`.ts`, `.tsx`, `.js`, `.mjs`, `.css` and similar)
  stay under 500 lines. A pre-commit hook (husky, set up by `bun install`) refuses
  a longer file. Files that were longer when the rule came in are listed in
  `scripts/file-lines-baseline.json` and may shrink but not grow. After you split
  one, run `bun run lines:update` to drop it from the list. `bun run lines:check`
  checks the whole repository.
- **Tests:** add tests with every change. Don't commit `.only` or `.skip`, and write
  assertions inside `test()` blocks.
- **Secrets:** never commit `.env` files, tokens or keys.
- **Security issues:** report them privately as described in
  [SECURITY.md](SECURITY.md), never in a public issue or pull request.

## Commits and pull requests

- Keep pull requests focused on one change, with a description of what changed, why,
  and how you tested it.
- Reference the backlog item (for example `B7` or `H8` from `docs/v5-backlog.md`,
  or `L8` from `docs/v6-plan.md`) when there is one.
- No CI runs on this repository at the moment. Run the checks above yourself and
  paste their result in the pull request; a maintainer runs them again before
  merging.
