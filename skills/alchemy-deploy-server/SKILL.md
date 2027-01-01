---
name: alchemy-deploy-server
description: Create a new game server on Alchemy (Minecraft Java, Minecraft Bedrock, Team Fortress 2, Counter-Strike 2 and other games in the catalog). Choose game, plan and region from the live catalog, create the server with the SDK, have the user pay the checkout, wait until it is active and hand back the connect address. Use when the user asks to deploy, create, launch or host a new game server on Alchemy.
---

# Deploy a game server on Alchemy

Needs the setup from the `alchemy-setup` skill.

## Billing in one line

Each server is a paid monthly subscription (a self-hosted platform may bill by the
hour instead) that starts when the user pays the checkout; prices are on the plans
page (/docs/billing) and in `get_plans`, never quote them from memory.

## 1. Choose game, plan and region

Read the live catalog, never a list from memory:

- MCP: `get_plans` (plans with memory, CPU, storage, prices and billing mode).
- SDK: `await client.platform.catalog({ headers: { "X-Alchemy-Client-Capabilities":
  "regions-azure" } })` (games, plans, open locations; without the header Azure
  regions are left out) and
  `await client.platform.availability()` (stock per plan and location).

Ask the user for the game, how many players and which mods, then suggest the
smallest plan that fits and a location near the players. Show the plan's price
from the catalog and ask for a yes before creating anything.

## 2. Create

Creating needs an owner key scoped to all servers. The MCP server cannot create
servers, so use the SDK (or `POST /api/servers`). The SDK is not on npm yet, so
installing it fails for now; until then, use `POST /api/servers`.

```ts
import { Alchemy } from "@amajorai/alchemy-sdk";
const client = new Alchemy();
const { server, checkoutUrl } = await client.servers.create({
  gameId: "minecraft-java",
  location: "<open location id from the catalog>",
  name: "Friends SMP",
  planId: "<plan id from the catalog>",
});
```

- Minecraft needs the Mojang EULA. Ask the user to accept it, and only then
  send `acceptEula: true`. Without it the answer is `eula_required`.
- Leave `staticIp` out on the hosted service: servers there keep their address. On a
  self-hosted platform whose catalog says `features.staticIpAddon: true`, it adds a
  fixed address and wake-on-connect. It costs extra; ask first.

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
line on sleep: an empty server goes to sleep, keeps its address, and is woken from
the panel, the API or a schedule.
