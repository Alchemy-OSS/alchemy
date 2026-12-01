# @amajorai/alchemy-sdk

TypeScript SDK and CLI for the Alchemy API: run your game servers from code.

## Install

```bash
bun add @amajorai/alchemy-sdk
# or: npm install @amajorai/alchemy-sdk
```

Create an API key in the panel under **Account → API keys** and set it as
`ALCHEMY_API_KEY`. Give the key only the servers and permissions your program
needs. Set `ALCHEMY_API_URL` to the address of your Alchemy API, for example
`https://api.example.com`. There is no built-in address: the client throws
when it is missing, so your key is only ever sent where you point it.

## Use

```ts
import { Alchemy } from "@amajorai/alchemy-sdk";

const client = new Alchemy(); // reads ALCHEMY_API_URL and ALCHEMY_API_KEY
for (const server of await client.servers.list()) {
  console.log(server.name, server.status, server.connectAddress);
}
// Wake a sleeping server and wait until players can join.
await client.servers.wake(serverId);
await client.servers.waitFor(serverId, "active");
await client.servers.command(serverId, "say Welcome back");
```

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
| `client.servers` | List, create, update, delete, power, sleep, wake, plan, add-ons, console, stats, metrics |
| `client.files` | List, read, write, upload, download, archive |
| `client.backups` | Create, restore, delete, offsite copies, what backups leave out |
| `client.schedules` | Scheduled tasks |
| `client.players` | Online players, kick, ban, whitelist |
| `client.mods` | Search, install, remove |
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
the server is removed.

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
Rate limits are waited out for you. Failed reads are retried; writes never are.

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

```bash
export ALCHEMY_API_URL=https://api.example.com
export ALCHEMY_API_KEY=agc_...
bunx @amajorai/alchemy-sdk servers
bunx @amajorai/alchemy-sdk status lobby
bunx @amajorai/alchemy-sdk wake lobby --wait
bunx @amajorai/alchemy-sdk cmd lobby say Restart in 5 minutes
bunx @amajorai/alchemy-sdk logs lobby -f
```

Add `--json` to any command for output a script can read.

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
`src/generated/api.ts` holds the types of the API. It is generated from the
API contract in the main repository (`bun run generate` there), so do not
edit it by hand.

Security problems: see [SECURITY.md](./SECURITY.md).

## License

MIT, copyright A Major Pte. Ltd.
