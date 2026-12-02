---
name: alchemy-deploy-server
description: Create a new game server on Alchemy (Minecraft Java, Minecraft Bedrock, Team Fortress 2, Counter-Strike 2 and other games in the catalog). Choose game, plan and region from the live catalog, create the server with the SDK, have the user pay the checkout, wait until it is active and hand back the connect address. Use when the user asks to deploy, create, launch or host a new game server on Alchemy.
---

# Deploy a game server on Alchemy

Needs the setup from the `alchemy-setup` skill. If you have the
`plan_game_server` tool, use the `alchemy-buy-and-build` skill instead: it
handles add-ons, quotes and approval in one flow.

## Billing in one line

Each server is a paid subscription (or hourly usage, depending on the
platform) that starts when the user pays the checkout; prices are on the plans
page (/docs/billing) and in `get_plans`, never quote them from memory.

## 1. Choose game, plan and region

Read the live catalog, never a list from memory:

- MCP: `get_plans` (plans with memory, CPU, storage, prices and billing mode).
- SDK: `await client.platform.catalog()` (games, plans, locations) and
  `await client.platform.availability()` (stock per plan and location).

Ask the user for the game, how many players and which mods, then suggest the
smallest plan that fits and a location near the players. Show the plan's price
from the catalog and ask for a yes before creating anything.

## 2. Create

Creating needs an owner key scoped to all servers. The MCP server cannot create
servers, so use the SDK (or `POST /api/servers`):

```ts
import { Alchemy } from "@amajorai/alchemy-sdk";
const client = new Alchemy();
const { server, checkoutUrl } = await client.servers.create({
  gameId: "minecraft-java",
  location: "fsn1",
  name: "Friends SMP",
  planId: "<plan id from the catalog>",
});
```

- Minecraft needs the Mojang EULA. Ask the user to accept it, and only then
  send `acceptEula: true`. Without it the answer is `eula_required`.
- `staticIp: true` adds the Static IP add-on (a fixed address and
  wake-on-connect). It costs extra; ask first.

## 3. Payment

If `checkoutUrl` is not null, give it to the user to open and pay. You never
pay and never see card details. The server waits in `pending_payment` until
they do. A fresh link comes from `client.servers.checkout(server.id)`.

## 4. Wait until it is ready

```ts
const ready = await client.servers.waitFor(server.id, "active", {
  timeoutMs: 30 * 60 * 1000,
});
console.log(ready.connectAddress);
```

The status goes `queued`, `provisioning`, `installing`, then `active`. The
first install takes minutes, longer for large games such as CS2. If it ends in
`error`, read the job log (`client.servers.jobs(id)`) and see the
`alchemy-troubleshoot` skill.

## 5. Hand back

Give the user the connect address (`connectAddress`), the panel link, and one
line on sleep: an empty server goes to sleep and wakes again when started or,
with the Static IP add-on, when a player joins.
