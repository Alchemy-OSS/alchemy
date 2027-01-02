# Testing

How the test suites of this monorepo are organised, how to run them, and
which checks gate a merge. CI runs everything below in
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (unit, typecheck,
lint and drift checks, build, coverage) and
[`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml) (Playwright).

## Checks before a merge

CI runs on every push, but a change is checked before it lands. On one
machine, from the repository root:

```bash
bun install && bun run setup                 # once: .env files, mongod binary
bunx ultracite check                         # lint (as the lint job)
bun run --cwd apps/fumadocs generate:openapi --check
bun scripts/check-env-docs.ts                # env vars documented (M14)
bun run check-types                          # every package
bun run test                                 # the gate: every unit suite, Mongo suites in full, 0 skipped
bun run coverage                             # four suites + floors table
bun run --cwd packages/e2e e2e               # Playwright (every project)
```

`bun run test` is the merge gate for unit tests (see "The gate" below): it
fails when a Mongo suite skips a test or logs `MongoDB unavailable`, so
the authorization matrix and every other Mongo-backed test really run. The
agent's root-only tests need `sudo REQUIRE_ROOT_TESTS=1 bun test --timeout 60000`
in `apps/agent` (or the `oven/bun:1.4.5` container as root, like the
`agent-root` job). Paste the commands you ran and their summary lines in
the pull request ("How it was tested").

## Suites

Every suite uses `bun test` (Bun 1.4.5). Run a suite with `bun run test` in its
package directory (`bun run test:mongo` for server and e2e-stack, which
have Mongo-backed tests), all of them from the root with `bun run test` (the
gate) or `bun run test:quick` (see below), or with `bunx turbo test` (the `test` task is uncached and passes
`REQUIRE_MONGO`, `REQUIRE_ROOT_TESTS`, `SKIP_MONGO` and `MONGOMS_*`
through).

| Suite | Directory | Command | Notes |
|---|---|---|---|
| server | `apps/server` | `bun run test` (quick), `bun run test:mongo` (gate) | With `test` (it sets `SKIP_MONGO=1`) the Mongo-backed tests, the authorization matrix among them, report as skipped; `test:mongo` runs them with `REQUIRE_MONGO=1` against `TEST_MONGO_URL` or a `mongod` it starts (`mongodb-memory-server`). |
| agent | `apps/agent` | `bun test --timeout 60000` | Linux only (tar, zip, python3, FIFOs, uids). Root-only file/SFTP/backup tests skip unless run as uid 0. |
| waker | `apps/waker` | `bun test --timeout 30000` | |
| web | `apps/web` | `bun test src` | View models, helpers and component logic; no browser. |
| native | `apps/native` | `bun test` | |
| extension | `apps/extension` | `bun test` | |
| docs | `apps/fumadocs` | `bun test` | Generated tables against `@alchemy/shared`. |
| infra | `packages/infra` | `bun test` | Cloud-init renders, boot contract (game x plan x static IP). Tests that run the VM's shell scripts or need permission bits (`egress-script`, `host-linux`) skip on Windows. |
| sdk | `packages/sdk` | `bun test` | The TypeScript SDK, including the generated API types. |
| mcp | `packages/mcp` | `bun test` | The MCP server's tools and safety checks. |
| shared | `packages/shared` | `bun run test` | The contract, including `v6-contract.test.ts` and `v7-contract.test.ts`. |
| e2e-stack | `packages/e2e` | `bun run test` (quick), `bun run test:mongo` (gate) | The e2e and dev stacks (env merge, seed idempotency against a real `mongod`, the inbox page), the CI workflow assertions, TOTP and coverage helpers. |
| scripts | repository root | `bun run test:scripts` | Including `check-env-docs`, `test-sleep-budget` and the quick lane's own checks. |
| e2e (Playwright) | `packages/e2e` | `bun run e2e` | Browser journeys against the full local stack; see below. |

Typecheck each package with `bun run check-types` (`compile` in
`apps/extension`, `types:check` in `apps/fumadocs`). Lint and format the
whole repository with `bunx ultracite check` (`bunx ultracite fix` to apply
fixes).

## The gate (`bun run test`) and the Mongo lane (`bun run test:mongo`)

`bun run test` at the root is the unit-test gate a merge needs. It runs
the same suites as the quick lane below with one difference: a package
that has a `test:mongo` script (apps/server and packages/e2e) runs that
script, with `REQUIRE_MONGO=1`, instead of its quick `test`. Such a suite
**fails** unless it ends with **0 skipped** tests and never logs
`MongoDB unavailable`, so the authorization matrix (`authz-matrix.test.ts`)
and every other Mongo-backed test can never pass by skipping.
`bun run test:mongo` runs only those two suites. Both take `--only` and
`--verbose` like the quick lane, and the CI Mongo lanes call the same
runner (`bun scripts/test-quick.ts --mongo --only server`).

MongoDB comes from one of two places:

- `TEST_MONGO_URL` set: the server suite uses that running MongoDB. Each
  test file gets a database of its own (the URL's database name plus a
  unique suffix), dropped when the file ends, so files never share
  documents. Use a free port of your own,
  never the 27017 or 27018 of a dev or production database:

  ```bash
  docker run -d --name test-mongo -p 127.0.0.1:27917:27017 mongo:8
  TEST_MONGO_URL=mongodb://127.0.0.1:27917/alchemy-test bun run test
  docker rm -f test-mongo
  ```

- Unset: each server test file and the e2e seed tests start a throwaway
  `mongod` from the `mongodb-memory-server` binary on a free port (the
  first run downloads it, see `REQUIRE_MONGO` below).

The e2e seed tests always start their own `mongod` (they restart it to
test a persistent data directory), so the binary is needed either way.

## The quick lane (`bun run test:quick`)

`bun run test:quick` (`scripts/test-quick.ts`) runs every package's quick
unit suite in order and ends with one line per package (pass, fail and skip
counts, files, seconds) and a total. A suite is each workspace package's
`test` script plus the root `test:scripts`, so adding a package with a `test`
script adds it to the lane. `--only web,sdk` runs a subset, `--verbose`
streams the output, and every suite's log lands in `coverage/quick/`.

The quick lane needs no MongoDB, Docker or browser:

- It sets `SKIP_MONGO=1`. Mongo-backed tests (`mongoTest` in apps/server,
  the seed tests in packages/e2e) report as **skipped** and no `mongod`
  starts. The gate (`bun run test`) runs them; see above. The quick lane
  alone is never enough for a merge.
  The two switches contradict each other; setting both is an error.
- Linux-only suites run only on Linux. The agent suite needs the tools of
  the game VMs (tar, zip, python3, FIFOs, uids, POSIX signals), so on
  Windows and macOS the summary lists it as `not run` with that reason, and
  it runs on the server or in WSL. Inside other suites, tests that run the
  VMs' shell scripts or need permission bits skip on Windows (they say so in
  the skip count) and run on Linux.
- A test file that no `test` script reaches fails
  `scripts/test-suites.test.ts`, so a new test folder cannot be left out
  silently.

## `REQUIRE_MONGO` and `REQUIRE_ROOT_TESTS`

Some tests depend on the environment. Locally they skip when it is
missing; in CI that would hide failures, so two switches turn a skip into
a failure:

- **`REQUIRE_MONGO=1`.** The server helpers (`apps/server/test/helpers/mongo.ts`)
  and the e2e helper (`packages/e2e/src/stack/mongo.ts`) throw instead of
  skipping when `mongod` cannot start. The `test:mongo` scripts set it, and
  the gate runner also fails a Mongo suite on any skipped test or a
  `MongoDB unavailable` line. CI runs
  `bun packages/e2e/src/ci/require-mongod.ts` first. Run it before you push:

  ```bash
  bun run test:mongo              # at the root: server and e2e-stack
  ```

  The first run downloads a `mongod` binary into `MONGOMS_DOWNLOAD_DIR`
  (CI caches it).
- **`REQUIRE_ROOT_TESTS=1`.** The agent's uid-dropping tests need root. The
  `agent-root` job runs the agent suite as root in the `oven/bun:1.4.5`
  container with this flag, and fails if any test is skipped. Locally:

  ```bash
  sudo REQUIRE_ROOT_TESTS=1 bun test --timeout 60000   # in apps/agent
  ```

## The e2e stack

`packages/e2e` boots the whole product locally (`src/stack/main.ts`):

1. `mongod` from `mongodb-memory-server`;
2. a JSON **mail sink** (`E2E_MAIL_SINK_PORT`, default 3102);
3. an HTTPS **webhook receiver** with a throwaway self-signed certificate
   (`E2E_HOOK_PORT`, default 3103);
4. the **API** (`E2E_API_PORT`, default 3100) with the local provisioner
   driver (game servers are local processes), billing disabled and fresh
   secrets per run;
5. the **web app** (`E2E_WEB_PORT`, default 3101) as `next dev` or, with
   `E2E_WEB_MODE=start`, a production build.

Playwright starts the stack as its `webServer`. Outside CI an already
running stack is reused, so specs can be iterated quickly:

```bash
cd packages/e2e
bun run stack                    # terminal 1: boot and keep running
bun run e2e:v6                   # terminal 2: one project (core, v5, v6, v7)
bun run e2e --project=flows-phone # or any project by its name
bun run e2e                      # every project
```

Logs land in `packages/e2e/.stack/logs/{mongod,api,web}.log`. Game data
lives in a temp directory removed on exit (`E2E_KEEP_DATA=1` keeps it).
The stack strips every variable the apps' `.env.schema` files declare from
the host env, so a developer's shell or a CI secret never leaks in.

### Seams

The API exposes test-only seams. The config refuses all of them when
`NODE_ENV=production`.

| Seam | What it does | Used by |
|---|---|---|
| `E2E_MAIL_SINK_URL` | Every email is POSTed as JSON to the sink instead of SMTP. Specs read them with `GET /messages?to=`. | Sign-up verification, invites, password reset (`src/lib/mail.ts`). |
| `NOTIFY_ALLOW_PRIVATE_HOSTS=1` | Webhook channels may target loopback and plain http. | Webhook delivery to the stack's receiver (`GET /hooks` on the sink). It does not apply to Discord or Slack channels, whose URLs must be the real providers'. |
| `E2E_TEST_ROUTES=1` | Mounts `/api/_test/*` (agent pid files, forced disconnects). | Crash notifications, agent reconnects. |
| `GET /stack` on the sink | Hands workers the run's database URL. | `src/lib/db.ts`, for state no API can produce. Use it sparingly. |

Specs must look like distinct clients: Better Auth rate-limits per IP, so
`Api` sends its own `X-Forwarded-For`, and the `page` fixture does the same for
the page's own API calls. Call `useOwnClientIp(page)` for a page a test opens
itself. Every test creates its own account
(`account` fixture) and server (`server` fixture). No state passes between
specs.

### Projects

- `core`: the v1 to v4 journeys (sign-up, deploy, console, files, members,
  plans, backups, notifications, API keys, navigation and accessibility).
- `v5`: consent, EULA, waitlist, static IP, account export and deletion,
  client capabilities.
- `v6`: password reset, 2FA (TOTP computed in the test, RFC 6238, see
  `src/lib/totp.ts`), sessions list and revoke, the account audit log and its
  CSV, Slack channels, `/status`, and the docs links.
- `v7`: crash incidents (an `OutOfMemoryError` line is echoed into the
  console with `say`, then the game is killed through the `/api/_test`
  seam; the spec expects the banner with its cause and "Change plan", the
  Crashes list on the Activity tab, "Explain with assistant" only when the
  catalog reports the assistant, and per-incident dismissal), schedule
  templates ("Daily restart with warnings" lists its next run), console
  search (Ctrl/Cmd+F) and "Download log", and file search (by name, then
  by content opening the editor). Helpers: `src/lib/v7.ts`.
- `flows-desktop` and `flows-phone`: the same walk (`tests/flows`) at
  1440x900 and on a 390x844 touch screen. It opens the public pages, sign
  in and out, the deploy wizard, every section of the server panel from its
  own navigation, the account pages and the operator pages.
  `expectHealthyPage` (`src/lib/flow-page.ts`) asks the same of each page:
  a heading, no error screen, no sideways scroll, no browser error. It also
  saves a screenshot in the test's folder under `test-results`.
  `expectBottomDrawer` checks that a phone's menus and dialogs are drawers
  of about half the screen.

The suite creates servers in `OPEN_LOCATION` (`src/lib/locations.ts`), the
product's own default, so it follows the region that is open for sale.

### How fast the signed-in pages are

`tests/speed` measures instead of checking, so it has its own config and is
not part of `bun run e2e`. The `signed-in` job of speed.yml runs it on `main`'s
code, with a demo account made for the run: the dashboard, the server page
and the console on a phone (slow 4G, slower processor) and a desktop, each
five times (`SPEED_RUNS`) with an empty cache. It then opens the same pages
15 more times (`SPEED_AGAIN_RUNS`) with the scripts in the cache and nothing
slowed down, for the layout shift alone: a page may jump in some loads only.
It prints a table of the median and the worst load, and fails only when a
page never shows. A layout shift over 0.1 is bold even when only one load has
it, with how many did. Every time counts from the moment the address is
opened or the click happens. The files each page loaded, and what moved from
where to where, are in the run's artifact `speed-signed-in`.

```bash
gh workflow run speed.yml --ref main
```

### Real checkouts in Polar's sandbox

`tests/polar` pays on Polar's own checkout page, in the sandbox, with a test
card. It has its own config, runs only by hand and needs the Actions secret
`ALCHEMY_POLAR_SANDBOX_TOKEN` (products, subscriptions, checkouts, customers,
webhooks and refunds: write; orders: read).

`src/polar/main.ts` makes two fixed-price products and a webhook for the run,
opens a tunnel to `src/polar/relay.ts` and starts the stack with subscription
billing. The relay lets in only the webhooks of the run's own buyers. Polar
signs for new webhooks in a new way; when the API refuses that signature, the
relay signs again in the old way, so the other tests still run, and the test
of the signature fails. `src/polar/cleanup.ts` ends and deletes what the run
made, also after a failure.

```bash
gh workflow run polar-sandbox.yml --ref main
```

### Node loads the specs

Playwright loads the specs, and what they import from `@alchemy/shared`,
under Node. Everything else here runs under Bun, which accepts more: a JSON
import without `with { type: "json" }` works in Bun and stops Node. The unit
test `src/ci/playwright-loads.test.ts` lists every spec under Node on each
push, so such an import fails there and not in the nightly run.

### Production build (as e2e.yml runs it)

The web build inlines its public URLs, so it must be made for the stack's
ports. CI-6: the docs links point at the local docs URL, which a
production build allows only with `ALLOW_LOCAL_DOCS_URL=1`. The docs site
itself is not started; specs assert the hrefs.

```bash
cd apps/web
NEXT_PUBLIC_SERVER_URL=http://localhost:3100 \
NEXT_PUBLIC_SITE_URL=http://localhost:3101 \
NEXT_PUBLIC_DOCS_URL=http://localhost:4000 \
ALLOW_LOCAL_DOCS_URL=1 \
bun run build
cd ../../packages/e2e
CI=true E2E_WEB_MODE=start bun run e2e
```

`src/ci/workflows.test.ts` checks that e2e.yml sets exactly these build
variables (`productionBuildEnv()` in `src/stack/env.ts`).

### E2E workflow dry run

To prove the workflow works without GitHub, run its steps in order on
Ubuntu 24.04 (the runner image): `bun install --frozen-lockfile`,
`bun packages/e2e/src/ci/require-mongod.ts`,
`bunx playwright install --with-deps chromium` (in `packages/e2e`), the
production build above, then `bun run e2e` with `CI=true`,
`E2E_WEB_MODE=start` and the job's port variables. On failure, the job
uploads `playwright-report`, `test-results` and `.stack/logs`. The last
path is hidden, so the upload sets `include-hidden-files: true`.

## The dev stack (`bun run dev:stack`) vs the e2e stack

Both are built from `packages/e2e/src/stack` (mongod, mail sink,
processes), but they serve different people:

| | e2e stack (`bun run --cwd packages/e2e stack`) | dev stack (`bun run dev:stack`) |
|---|---|---|
| For | Playwright | People working on the product |
| Ports | 3100 API, 3101 web, 3102 sink, 3103 hooks | 3000 API, 3001 web, 3999 sink (fixed, as in `.env.example`) |
| Database | throwaway `mongod`, removed on exit | `.dev/mongo`, kept (or `DEV_MONGO_URL`) |
| Secrets | fresh per run | `apps/server/.env` from `bun run setup` (sessions survive restarts) |
| Host env | stripped of every schema variable | your `.env` files, with the stack's overrides on top |
| `E2E_TEST_ROUTES` | on | **off** |
| Game data | temp dir | `.dev/data` (local agents are respawned on the next start) |
| Extras | webhook receiver | HTML inbox at `http://127.0.0.1:3999/`, `--with-native` runs Expo |

The one-command flow from a clean clone:

```bash
bun install
bun run setup        # Bun version check, .env from .env.example, secrets, mongod, env:generate
bun run dev:stack    # terminal 1
bun run seed         # terminal 2: idempotent demo data
```

`bun run setup` never overwrites a value you set (only empty values and the
example's `change-me…` placeholders are filled) and only writes keys the
app's `.env.schema` declares; `--dry-run` reports without writing.
`bun run seed` creates, through the product's own API, the admin
`dev@alchemy.localhost` (in the stack's `ADMIN_EMAILS`), the member
`member@alchemy.localhost`, a stopped Minecraft Java server
`dev-minecraft` shared with the member (`console.read` + `power`), an
email channel "Dev inbox" and a waitlist entry. Passwords are printed once
and kept in `.dev/seed-credentials.json` (mode 0600) so a re-run signs in
instead of creating. Re-running is safe; it also repairs drifted member
permissions. `.dev/` is git-ignored. Logs: `.dev/logs/<name>.log`.

For an external MongoDB: `docker compose -f packages/e2e/docker-compose.dev.yml up -d`,
then `DEV_MONGO_URL=mongodb://127.0.0.1:27017/alchemy-dev bun run dev:stack`.

Sold out in the dev stack: without a Hetzner token every plan is in stock
(`source: "static"`). `E2E_SOLD_OUT` lists plan and location pairs the API
reports sold out on top of that, for example
`E2E_SOLD_OUT=blaze@fsn1,blaze@nbg1 bun run dev:stack`. The wizard's region
step, `GET /api/plans/availability` and the create's 409
`capacity_unavailable` (with its `alternatives`) then behave as they do when
Hetzner runs out. Like the other `E2E_*` seams it is refused when
`NODE_ENV=production`.

## Coverage

`bun run coverage` (`packages/e2e/src/ci/coverage-run.ts`) is the local
stand-in for the CI coverage jobs: it runs server (`REQUIRE_MONGO=1`),
agent, shared and web with lcov coverage into `coverage/coverage-<suite>/`
(logs in `coverage/<suite>.log`), then prints the raw table and the
**floors** table: totals recomputed without each suite's excluded files,
the floor and the delta. It works offline once `bun run setup` cached the
`mongod` binary. `--only server,web` runs a subset, `--report-only`
re-prints the last run, and `--enforce` exits 1 below a floor (by default
it only warns). A failing test suite always exits 1.

The floors live in `packages/e2e/src/ci/coverage-floors.json`: per suite
`{ lines, funcs }` about one point below the lcov totals (hit / found)
measured with v7 merged, plus `exclude` globs, each with a reason (code that runs in a
child process bun cannot instrument, generated files, test seams, a Bun
line-coverage misreport). Raise a floor when a suite improves; never lower
one to get a change through. The floors are lcov totals, not the "All
files" row of bun's text reporter (that row averages per-file percentages
and lists functions first), so compare with `bun run coverage` only. The agent floor assumes the root run (the
uid-dropping tests skip otherwise), so expect an agent warning when you run
it as a normal user.

The `coverage` job in ci.yml runs

```bash
bun test --coverage --coverage-reporter=lcov --coverage-dir=coverage
```

for server (with `mongod`), agent, shared and web. It uploads each
`coverage/lcov.info` as a `coverage-<suite>` artifact. `coverage-summary`
then writes a line and function table plus the floors table to the run
summary (`packages/e2e/src/ci/coverage-summary.ts`, without `--enforce`).
Coverage is informational in CI.
Both jobs are `continue-on-error`, no threshold is set, and neither is a
required check. Use the report to choose test targets. Locally, add
`--coverage` to any `bun test` for a text table.

## No fixed sleeps

Never assert after a fixed `Bun.sleep` or `page.waitForTimeout`. On a
loaded CI runner the sleep is too short (flaky failure), and on a fast
machine it hides a regression (the event never came, but the check ran
too early to notice). Poll instead, with an explicit deadline and a
message:

```ts
// Playwright
await expect
	.poll(async () => (await api.server(id))?.status, {
		message: "server running",
		timeout: 120_000,
	})
	.toBe("running");

// bun test: wait for the event, or poll with a deadline
const deadline = Date.now() + 5000;
while (!condition()) {
	if (Date.now() > deadline) throw new Error("condition not met within 5 s");
	await Bun.sleep(25);
}
```

A negative check ("nothing happens") must wait for a positive signal that
proves the system got past the point where it would have happened, such
as a later event or a status change. A bare sleep is not enough.

### Fake timers in Bun 1.4.2

For timer-driven code (debounces, backoff, limiter refill), prefer fake
timers to polling:

```ts
import { jest } from "bun:test";

jest.useFakeTimers();
try {
	startDebouncedThing();
	jest.advanceTimersByTime(250);
	// No async advance in Bun 1.4.2: let promise callbacks run.
	await Promise.resolve();
	expect(thing.fired).toBe(true);
} finally {
	jest.useRealTimers();
}
```

Bun 1.4.2 mocks `setTimeout`, `setInterval` and `Date.now`, but has no
`advanceTimersByTimeAsync`: after advancing, `await Promise.resolve()` (once
per chained `await` in the code under test). Better still, inject `now`
or the timings into the code (as `lib/rate-limit.ts` and the scheduler's
`StepTimings` do) and test with plain numbers.

### The sleep budget

`scripts/test-sleep-budget.ts` counts `Bun.sleep(` and `sleep(` calls in
`apps/*/test/**` and `packages/*/{src,test}/**/*.test.ts` and fails when the
total exceeds `scripts/test-sleep-budget.json`. ci.yml runs it in the lint
job (`bun test ./scripts/test-sleep-budget.test.ts`); locally it runs with
`bun test ./scripts`. When you remove sleeps, lower the budget in the same
change; never raise it to add one. Playwright specs use `expect.poll` and
are not counted.

## Drift checks (lint job)

Besides Biome, the lint job runs three repository checks that are cheap
and catch drift nobody sees in review:

- `bun run --cwd apps/fumadocs generate:openapi --check`: the generated API
  reference matches `API_ROUTES`;
- `bun scripts/check-env-docs.ts` (M14): every variable in an
  `.env.schema` (and the agent, waker and infra key lists) is documented in
  the self-hosting docs, and every documented one exists;
- `bun test ./scripts/test-sleep-budget.test.ts` (M9): see above.

`src/ci/workflows.test.ts` asserts these steps exist, in order.

## Required checks

Branch protection on `main` must require these checks from the **CI**
workflow (the owner sets this under Settings, Branches):

- `lint` (Biome and the drift checks)
- `typecheck (<package>)` (every matrix entry)
- `unit (<suite>)` (every matrix entry, including `unit (docs)`)
- `agent-root`
- `build (<app>)` (every matrix entry)

These jobs fail closed. A missing `mongod`, a skipped Mongo suite or a
skipped root test fails the job. ci.yml never skips them by event action,
so a skipped run can never stand in for a failed one. `coverage` and
`coverage-summary` are **not** required. **E2E / e2e** runs on pull
requests labelled `e2e` and is required for those by convention.

## Nightly and scheduled jobs

| Workflow | Schedule (UTC) | What |
|---|---|---|
| ci.yml | daily 03:17 | The full CI on `main`. |
| e2e.yml | daily 03:17 | The Playwright suite against a production build. |
| image-digests.yml | Mondays 04:23 | Refreshes pinned container image digests on the branch `chore/image-digests`; somebody brings it to `main`. |
| platform-scheduled.yml | daily 04:37 | `hetzner-preflight`: every sellable plan in stock, waker candidates, memory table. |
| platform-scheduled.yml | Mondays 04:41 | `check-unit-economics`: live Hetzner prices, margin on every price. |
| speed.yml | Mondays 05:23 | How fast the live public pages are on a phone (`scripts/measure-speed.mjs`), and the signed-in pages of `main` on the e2e stack. |
| Dependabot | Mondays 05:23 | One grouped PR bumping GitHub Actions majors. |

polar-sandbox.yml has no schedule: it pays in Polar's sandbox when somebody
starts it.

A failing scheduled platform check opens or updates one issue labelled
`ops-alert`, and the next green run closes it. Every workflow can also be
started by hand (`workflow_dispatch`). All jobs run on `ubuntu-24.04`, and
every action is on a Node 24 major.
