<p align="center">
  <a href="https://alchemy.titan.tf">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-sdk/main/.github/banner-dark.png" />
      <img src="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-sdk/main/.github/banner.png" alt="Alchemy SDK: run your game servers from code. Three lines that wake a server and greet its players, between a slime that sleeps and one that is awake" width="100%" />
    </picture>
  </a>
</p>

<h1 align="center">Alchemy SDK</h1>

<p align="center">
  Run your game servers from TypeScript: start, stop, sleep, wake and resize them, send console commands, and watch players and the console live.
</p>

<p align="center">
  <a href="https://github.com/Alchemy-OSS/alchemy-sdk/actions/workflows/ci.yml"><img src="https://shieldcn.dev/github/ci/Alchemy-OSS/alchemy-sdk.svg?workflow=ci.yml&branch=main" alt="Checks" /></a>&nbsp;
  <a href="https://alchemy-docs.titan.tf/docs/api/sdk"><img src="https://shieldcn.dev/badge/Read-the_docs-18181B.svg?logo=lucide:book-open&logoColor=white" alt="Read the docs" /></a>&nbsp;
  <a href="./LICENSE"><img src="https://shieldcn.dev/badge/License-MIT.svg?logo=opensourceinitiative" alt="MIT" /></a>
</p>

## Install

Build it once with [Bun](https://bun.sh):

```bash
git clone https://github.com/Alchemy-OSS/alchemy-sdk
cd alchemy-sdk && bun install && bun run build
```

Then add it to your project, here in a folder next to it:

```bash
mkdir ../my-servers && cd ../my-servers
bun add ../alchemy-sdk
```

## First example

This one needs no key. Save it as `status.mjs` in your project:

```js
import { Alchemy } from "@amajorai/alchemy-sdk";

const client = new Alchemy({ baseUrl: "https://alchemy-api.titan.tf" });
const { components } = await client.platform.status();
for (const { label, status } of components) {
  console.log(`${label}: ${status}`);
}
```

Run it with `node status.mjs` or `bun status.mjs`:

```text
Dashboard and API: operational
Server creation and changes: operational
Wake on connect: operational
```

## Your own servers

Create an API key in the [panel](https://alchemy.titan.tf) under
**Account → API keys**. Give it only the servers and permissions your program
needs, and set two variables:

```bash
export ALCHEMY_API_URL=https://alchemy-api.titan.tf # or the address of your own Alchemy
export ALCHEMY_API_KEY=agc_...
```

There is no built-in address: the client throws when it is missing, so your
key is only ever sent where you point it.

```ts
import { Alchemy } from "@amajorai/alchemy-sdk";

const client = new Alchemy(); // reads ALCHEMY_API_URL and ALCHEMY_API_KEY
for (const server of await client.servers.list()) {
  console.log(server.name, server.status, server.connectAddress);
}
// Wake a sleeping server and wait until players can join.
await client.servers.wake(serverId);
await client.servers.waitFor(serverId, (s) => s.powerState === "running");
await client.servers.command(serverId, "say Welcome back");
```

The [SDK page of the docs](https://alchemy-docs.titan.tf/docs/api/sdk) has more.

Related: the [Alchemy MCP server](https://github.com/Alchemy-OSS/alchemy-mcp),
which lets an AI assistant use this SDK for you, and
[Alchemy](https://github.com/Alchemy-OSS/alchemy) itself.

## What it does

Everything the panel does, from code: create servers, start and stop them, put
them to sleep, wake them, resize them, run console commands, manage files and
backups, and watch the console and player count live.

- No runtime dependencies. Runs on Node 22+ and Bun.
- Types for every route, generated from the API contract.
- MIT licensed, so you can use it in closed source programs.

The client groups the API by area:

| Group | What it does |
| --- | --- |
| `client.servers` | List, create, update, delete, power, sleep, wake, plan, add-ons, console, stats, metrics, what happens when the game stops answering |
| `client.files` | List, read, write, upload, download, archive |
| `client.backups` | Create, restore, delete, offsite copies, what backups leave out |
| `client.schedules` | Scheduled tasks |
| `client.players` | Online players, kick, ban, whitelist |
| `client.mods` | Search, install, remove |
| `client.datapacks` | Minecraft Java datapacks: search, install, update, remove |
| `client.sourceMods` | SourceMod and CounterStrikeSharp: framework, plugins, catalog, game admins |
| `client.worlds` | Switch, reset, import, export |
| `client.notifications` | Discord, Slack, email and webhook channels |
| `client.domains` | Subdomain and custom domains |
| `client.members` | Invites and permissions |
| `client.platform` | Catalog, stock and status (no key needed) |

Any route without a named method is one typed call away:

```ts
const { lines } = await client.request("get", "/api/servers/{id}/console", {
  params: { id: serverId },
  query: { lines: 100 },
});
```

`client.routes` has one typed method for every route an API key may call,
named like the tool of the same route in the Alchemy MCP server
(`install_modpack` there, `installModpack` here). It is generated from the API
contract, so a new route gets a method without anyone writing one:

```ts
await client.routes.installModpack({
  body: { packId: "fabulously-optimized", source: "modrinth" },
  params: { id: serverId },
});
```

## Live updates

```ts
const live = client.servers.connect(serverId, {
  console: ({ lines }) => console.log(lines.join("\n")),
  stats: ({ stats }) => console.log("players", stats.players?.online),
  power: ({ state }) => console.log("game is", state),
});

live.command("list");
// later
live.close();
```

The connection reconnects on its own and stops for good when your access to
the server is removed or your key is deleted.

## Errors

```ts
import { isApiError } from "@amajorai/alchemy-sdk";

try {
  await client.servers.command(serverId, "list");
} catch (error) {
  if (isApiError(error, "agent_offline")) {
    // The server is asleep or still starting.
  } else {
    throw error;
  }
}
```

Every failed request throws an `ApiError` with `status`, `code` and `details`.
Rate limits are waited out for you (up to 30 seconds). Failed reads are
retried; writes never are.

## Long work

Extracting an archive, a version change or a modpack can take minutes. The
client waits until the work has ended and returns its answer or throws its
error. A read may take 30 seconds and a change 2 minutes to answer; set
`timeoutMs` for another limit. Uploads and downloads take as long as they need.
Pass a `signal` to stop waiting; work that has started on the server goes on.

## Scale to demand

`Autoscaler` watches one server and moves it up a plan when memory or player
slots stay above 85% for ten minutes, and down after a quiet hour. A plan
change restarts the game, so by default it waits until nobody is online.

```ts
import { Autoscaler, Alchemy } from "@amajorai/alchemy-sdk";

const scaler = new Autoscaler(new Alchemy(), serverId, {
  plans: ["spark", "ember", "blaze"],
});
await scaler.run();
```

It needs an owner key with **View console** and **Billing**. Pass
`{ dryRun: true }` to see what it would do first. `decideScale` is the same
decision as a pure function, for your own loop.

To scale out instead, keep a pool of servers and wake or sleep them with the
player count: see [`examples/pool.ts`](./examples/pool.ts).

## Webhooks

```ts
import { verifyWebhook } from "@amajorai/alchemy-sdk";

const event = await verifyWebhook({
  body: await request.text(), // the raw body, before JSON.parse
  header: request.headers,
  secret: process.env.ALCHEMY_WEBHOOK_SECRET,
});
if (event.event === "server.crashed") {
  // ...
}
```

## CLI

The package brings a command, `alchemy-sdk`. In a project that has it, and with
the two variables from above:

```bash
bun run alchemy-sdk servers
bun run alchemy-sdk status lobby
bun run alchemy-sdk wake lobby --wait
bun run alchemy-sdk cmd lobby say Restart in 5 minutes
bun run alchemy-sdk logs lobby -f
```

Add `--json` to any command for output a script can read. JSON is also the
default when the output is not a terminal, such as in a pipe, a script or an
AI agent. A failed command then prints one JSON document on stdout:
`{ "error": { "code", "message", "next", "link" } }`, where `next` says what
to do instead and `link` is a page for a person to approve or pay.

| Exit code | Meaning |
| --- | --- |
| 0 | Done |
| 1 | The API refused or failed, or could not be reached |
| 2 | Wrong command line or a missing setting; nothing was sent |
| 3 | A person must approve or pay first; the error holds the link |

## Develop

```bash
bun install
bun test
bun run check-types
bun run build
```

The code is developed in the
[main Alchemy repository](https://github.com/Alchemy-OSS/alchemy) under
`packages/sdk`; the repository `Alchemy-OSS/alchemy-sdk` is a copy of it.
`src/generated/api.ts` holds the types of the API and `src/generated/routes.ts`
the methods of `client.routes`. Both are generated from the API contract in
the main repository (`bun run generate` there), so do not edit them by hand.

Security problems: see [SECURITY.md](./SECURITY.md).

## License

MIT, copyright A Major Pte. Ltd.
