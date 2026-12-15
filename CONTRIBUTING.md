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
   API and the web app with the `local` provisioner, without a cloud account,
   Docker or Polar. In a second terminal, `bun run seed` creates demo accounts
   and a server. The panel is at http://localhost:3001 and the API at
   http://localhost:3000.

`bun run seed` prints the passwords of the two demo accounts once and keeps them
in `.dev/seed-credentials.json`. All local data lives in `.dev/`. The
[repository map](#repository-map) below and [ARCHITECTURE.md](ARCHITECTURE.md)
explain the layout.

## Before you open a pull request

Run, for every package you changed:

```bash
bunx ultracite fix          # format and lint (Biome); must end clean
bun run check-types         # or `bunx tsc --noEmit` in the package
bun test                    # in the package; keep every existing test green
```

`bun run coverage` runs every unit suite with coverage and compares it with the
committed floors; use it before larger changes.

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
- Link the issue the change fixes when there is one.
- [CI](.github/workflows/ci.yml) runs on every pull request: lint, type checks,
  every unit suite with MongoDB, the agent suite as root, and the builds. Keep it
  green, and run the checks above yourself first so it is.

## Repository map

| Path | What it is |
| --- | --- |
| `apps/server` | The API on Bun and Hono: accounts, REST and WebSocket, the connection hub for agents, machine provisioning, billing, schedules, alerts |
| `apps/web` | The Next.js site: landing page, games, pricing, deploy page, server list and server panel |
| `apps/native` | The phone app (Expo, React Native) |
| `apps/extension` | A browser extension with a status popup and a toolbar badge |
| `apps/agent` | The program on every game machine: runs the game in Docker, files, console, backups, players |
| `apps/waker` | The program that answers for sleeping servers with a static address and wakes them when a player joins |
| `apps/fumadocs` | The documentation site |
| `packages/shared` | The contract between all of them: games, plans and prices, protocol, API types |
| `packages/infra` | Infrastructure as code with [Alchemy](https://alchemy.run): one stack per game server, shared firewalls, the control plane |
| `packages/email` | Email templates and sending (useSend by default) |
| `packages/sdk`, `packages/mcp` | The TypeScript SDK and CLI, and the MCP server for AI agents (both MIT) |
| `packages/db`, `packages/auth`, `packages/ui`, `packages/config` | Database models, sign-in setup (Better Auth, password reset, two-step sign-in), shared interface parts, shared TypeScript config |
| `packages/e2e` | The local stack, demo data and Playwright end-to-end tests |
| `scripts` | Operator and repository scripts: unit economics, Hetzner stock check, firewall repair, launch smoke test, image digests, backups, drift checks |

## Commands

| Command | What it does |
| --- | --- |
| `bun run setup` | Prepare a fresh clone: `.env` files, secrets, MongoDB binary, typed env |
| `bun run dev:stack` and `bun run seed` | The local stack and its demo data |
| `bun run dev` | Every app in development mode |
| `bun run build` | Build every app |
| `bun run check-types` | Type check every package |
| `bun run check` and `bun run fix` | Lint and format with Ultracite (Biome) |
| `bun test` (in a package) | That package's tests |
| `bun run test` | Every unit suite, with the MongoDB suites in full |
| `bun run coverage` | Every unit suite with coverage, compared with the committed floors |
| `bun run lines:check` | Check that no source file is over 500 lines |
| `bun run --cwd apps/fumadocs generate:openapi` | Regenerate the API reference after changing a route |
| `bun run dev` in `apps/fumadocs` | The docs site at http://localhost:4000 |
| `HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts` | Compare plan prices with Hetzner's live prices; fails below a 10% margin |
| `HCLOUD_TOKEN=… bun scripts/hetzner-preflight.ts` | Report sold-out server types per location |

How the tests are organised: [docs/testing.md](docs/testing.md).
