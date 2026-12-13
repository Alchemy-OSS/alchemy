<h1 align="center">Alchemy</h1>

<p align="center">
  <b>Game servers that sleep when nobody plays.</b><br>
  An open source hosting platform for Minecraft, Team Fortress 2, Counter-Strike 2 and, in beta, Garry's Mod, Left 4 Dead 2, Rust, Valheim, Palworld, Terraria, Satisfactory and Project Zomboid.<br>
  Run it yourself, or build a hosting business on it.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
  <img alt="Runtime: Bun 1.4.5" src="https://img.shields.io/badge/bun-1.4.5-black">
</p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png"><img alt="The Alchemy home page: one click builds every part of a game server" src="docs/screenshots/home-light.png" width="900"></picture>
</p>

## What it is

Alchemy is everything a game server host needs, in one repository:

- **A panel for players and admins.** Pick a game, a size and a region, and a server is running a few minutes later. Console, files, backups, mods, players and schedules are one click away, on a computer or a phone.
- **One machine per server.** Every game server gets its own virtual machine on Hetzner Cloud. No noisy neighbours inside a shared box.
- **Sleep and wake.** When nobody has played for a while the machine is deleted and only the game data stays. Starting again takes a few minutes, and with a static address a player joining wakes it. An empty server costs a fraction of a running one.
- **The business around it.** Sign-up, two-step sign-in, team members with their own permissions, pay-by-the-hour or monthly billing through [Polar](https://polar.sh), email and Discord alerts, an operator page for the fleet.

## A look around

| | |
|---|---|
| **All your servers.** One list with address, status, players and memory. Start, stop or wake from the list. | **Deploy.** Game, size and region. Everything else has a sensible default. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png"><img alt="The server list" src="docs/screenshots/dashboard-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/deploy-dark.png"><img alt="The deploy page" src="docs/screenshots/deploy-light.png"></picture> |
| **One page per server.** Live usage on top, a short getting-started list, the console and what is happening right now. | **Console.** Live output, commands, and plain-word explanations when the game crashes. |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/server-overview-dark.png"><img alt="The overview tab of a server" src="docs/screenshots/server-overview-light.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/server-console-dark.png"><img alt="The console tab" src="docs/screenshots/server-console-light.png"></picture> |

More tabs on every server:

- **[Files](apps/fumadocs/content/docs/panel/files.mdx).** Browse, edit, upload, search inside files, pack and unpack archives. [SFTP](apps/fumadocs/content/docs/panel/sftp.mdx) for the rest.
- **[Backups](apps/fumadocs/content/docs/panel/backups.mdx).** One click or on a schedule, restore in place, optional copies in your own storage bucket.
- **[Mods](apps/fumadocs/content/docs/panel/mods.mdx).** Search Modrinth and install with a click. Modpacks and version switching for Minecraft.
- **[Players](apps/fumadocs/content/docs/panel/players.mdx).** Who is online, with kick, ban, op and allow list.
- **[Schedules](apps/fumadocs/content/docs/panel/schedules.mdx).** Restarts, backups, commands, sleep and wake at set times.

Every game has a page of its own, in its own style. This is Team Fortress 2:

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/game-tf2-dark.png"><img alt="The Team Fortress 2 page" src="docs/screenshots/game-tf2-light.png" width="900"></picture>
</p>

And the same panel on a phone:

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-dashboard-dark.png"><img alt="The server list on a phone" src="docs/screenshots/phone-dashboard-light.png" width="260"></picture>
  &nbsp;&nbsp;
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-server-dark.png"><img alt="A server on a phone" src="docs/screenshots/phone-server-light.png" width="260"></picture>
</p>

The pictures show the real panel on a local stack, where game servers are stand-ins (see [Try it on your computer](#try-it-on-your-computer)).

## Games

| Game | Notes |
|---|---|
| Minecraft: Java Edition | Vanilla, Paper, Purpur, Fabric, Forge, NeoForge, Quilt, and Modrinth, CurseForge and FTB modpacks |
| Minecraft: Bedrock Edition | |
| Team Fortress 2 | SourceMod-ready file access, RCON, SourceTV port |
| Counter-Strike 2 | Competitive, casual, deathmatch, wingman, workshop maps |
| Garry's Mod (beta) | Sandbox, TTT, DarkRP or any gamemode, Workshop collections |
| Left 4 Dead 2 (beta) | Co-op, versus, survival and scavenge, SourceMod-ready addons and custom campaigns |
| Rust (beta) | Custom seed and world size, Oxide plugins |
| Valheim (beta) | Crossplay, BepInEx mods |
| Palworld (beta) | Needs the Large plan (16 GB) |
| Terraria (beta) | A vanilla world, saved between sessions |
| Satisfactory (beta) | Needs the Large plan; the first game is created in the game client |
| Project Zomboid (beta) | Workshop mods and your own sandbox rules |

A game is one typed definition in [`packages/shared/src/games.ts`](packages/shared/src/games.ts) (the beta games in [`games-more.ts`](packages/shared/src/games-more.ts)), with its container image, ports, settings and how to tell that it has started.

## How it works

```mermaid
flowchart LR
  P[Player] -->|joins| G
  A[Admin in the browser<br>or the phone app] --> W[Web panel]
  W --> API[API<br>accounts, billing, schedules]
  API <-->|one outgoing connection<br>per server| AG
  API -->|creates and deletes machines| H[Hetzner Cloud]
  subgraph VM[One virtual machine per game server]
    AG[Agent] --> G[Game in a container]
    G --- D[(Game data disk)]
  end
  WK[Waker] -.->|a join while asleep<br>wakes the server| API
```

- The **agent** on each machine opens one outgoing connection to the API. Console, files and backups travel through it.
- **Sleep** deletes the machine and keeps the data disk. **Wake** creates a new machine around the same disk.
- The **waker** holds the address of sleeping servers that have the static address add-on, answers the game's server list, and wakes a server when a player tries to join.

More in [ARCHITECTURE.md](ARCHITECTURE.md).

## Try it on your computer

You need [Bun](https://bun.sh) 1.4.5 and nothing else. No cloud account, no Docker, no payment provider: game servers run as local stand-ins, so the whole panel works.

```bash
bun install && bun run setup   # .env files with generated secrets, a MongoDB binary, typed env
bun run dev:stack              # MongoDB, mail inbox, API and web app; keeps running
bun run seed                   # in a second terminal: demo accounts, a server, a channel
```

- Panel: http://localhost:3001
- API: http://localhost:3000
- Mail inbox (every email the API sends): http://127.0.0.1:3999/

`bun run seed` prints the passwords of the two demo accounts once and keeps them in `.dev/seed-credentials.json`. All local data lives in `.dev/`. See [Local development](apps/fumadocs/content/docs/self-hosting/local-development.mdx) for details.

## Run it for real

Production needs MongoDB 7 or newer, a Hetzner Cloud account with two projects, a Polar organization for payments, a Resend account for email, and a DNS zone. Follow the guides in order:

1. [Hetzner and Alchemy setup](apps/fumadocs/content/docs/self-hosting/hetzner-and-alchemy.mdx)
2. [The platform stack](apps/fumadocs/content/docs/self-hosting/platform-stack.mdx)
3. [Hetzner limits](apps/fumadocs/content/docs/self-hosting/hetzner-limits.mdx)
4. [Logs, metrics and alerts](apps/fumadocs/content/docs/self-hosting/observability.mdx)

Plans and prices are yours to set in [`packages/shared/src/plans.ts`](packages/shared/src/plans.ts). Those are the Europe prices; the other price zones (the United States and Singapore, closed unless `OPEN_PRICE_ZONES` opens them) follow Hetzner's own price for each plan there ([`packages/shared/src/hetzner-offers.ts`](packages/shared/src/hetzner-offers.ts)). `bun scripts/check-unit-economics.ts` compares them with Hetzner's live prices and fails when a plan would lose money.

The full documentation is the site in [`apps/fumadocs`](apps/fumadocs). Run `bun run dev` in that folder and open http://localhost:4000.

<details>
<summary><b>What is in the repository</b></summary>

| Path | What it is |
| --- | --- |
| `apps/server` | The API on Bun and Hono: accounts, REST and WebSocket, the connection hub for agents, machine provisioning, billing, schedules, alerts |
| `apps/web` | The Next.js site: landing page, pricing, deploy page, server list and server panel |
| `apps/native` | The phone app (Expo, React Native) |
| `apps/extension` | A browser extension with a status popup and a toolbar badge |
| `apps/agent` | The program on every game machine: runs the game in Docker, files, console, backups, players |
| `apps/waker` | The program that answers for sleeping servers and wakes them on join |
| `apps/fumadocs` | The documentation site |
| `packages/shared` | The contract between all of them: games, plans and prices, protocol, API types |
| `packages/infra` | Infrastructure as code with [Alchemy](https://alchemy.run): one stack per game server, shared firewalls, the control plane |
| `packages/db`, `packages/auth`, `packages/ui`, `packages/config` | Database models, sign-in setup (Better Auth, password reset, two-step sign-in), shared interface parts, shared TypeScript config |
| `packages/e2e` | Playwright end-to-end tests against a local stack |
| `scripts` | Operator scripts: unit economics, Hetzner stock check, firewall repair, launch smoke test, image digests, backups, API reference |

</details>

<details>
<summary><b>Everyday commands</b></summary>

| Command | What it does |
| --- | --- |
| `bun run setup` | Prepare a fresh clone: `.env` files, secrets, MongoDB binary, typed env |
| `bun run dev:stack` and `bun run seed` | The local stack and its demo data |
| `bun run dev` | Every app in development mode |
| `bun run build` | Build every app |
| `bun run check-types` | Type check every package |
| `bun run check` and `bun run fix` | Lint and format with Ultracite (Biome) |
| `bun test` (in a package) | That package's tests |
| `bun run coverage` | Every unit suite with coverage, compared with the committed floors |
| `bun run --cwd apps/fumadocs generate:openapi` | Regenerate the API reference (fumadocs-openapi) after changing a route |
| `HCLOUD_TOKEN=… bun scripts/check-unit-economics.ts` | Compare plan prices with Hetzner's live prices; fails below a 10% margin |
| `HCLOUD_TOKEN=… bun scripts/hetzner-preflight.ts` | Report sold-out server types per location |

How the tests are organised: [docs/testing.md](docs/testing.md).

</details>

## Contributing

Bug reports, fixes and new game definitions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Found a security problem? Please report it privately as described in [SECURITY.md](SECURITY.md), never in a public issue.

## License

Alchemy is open source under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`). Copyright (C) 2026 A Major Pte. Ltd.

In short: you may use, change and self-host it, also commercially. If you run a changed version as a service for other people, you must offer those users the source of your version under the same license. The license text decides, not this summary. See [NOTICE](NOTICE) for the copyright notice, the trademark terms and third-party components.

Two parts have a different license: the client SDK and CLI in [`packages/sdk`](packages/sdk) and the MCP server in [`packages/mcp`](packages/mcp) are MIT licensed ([SDK](packages/sdk/LICENSE), [MCP server](packages/mcp/LICENSE)), so programs that only call the API through them can keep any license.

Minecraft is a trademark of Mojang Synergies AB. NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT. Team Fortress 2 and Counter-Strike 2 are trademarks of Valve Corporation. All other game names and logos belong to their owners and are not licensed by this project.


## Use with AI agents

Claude, Cursor, Codex and other agents can run Alchemy servers for you:

- MCP server: `npx -y @amajorai/alchemy-mcp`, with `ALCHEMY_API_KEY` and
  `ALCHEMY_API_URL` in its settings. Read-only until you set
  `ALCHEMY_MCP_ACTIONS=1`. The **Connect an AI agent** card under Account,
  API keys has the config for each client.
- Agent Skills in [skills/](skills/README.md): `npx skills add Alchemy-OSS/alchemy-skills`.
- Docs for agents: [AI agents](apps/fumadocs/content/docs/ai-agents/index.mdx),
  `/llms.txt` and the agent setup guide `/setup.md` on the docs site.
