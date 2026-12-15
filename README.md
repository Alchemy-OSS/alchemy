<p align="center">
  <a href="https://alchemy.titan.tf">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/banner-dark.png" />
      <img src=".github/banner.png" alt="The Alchemy home page: programmable game server infrastructure, with a drawing of one game server's machine, panel, firewall and world disk" width="100%" />
    </picture>
  </a>
</p>

<h1 align="center">Alchemy</h1>

<p align="center">
  Programmable game server infrastructure: build a server with one click, the API or your AI agent, and it sleeps when nobody plays, so you only pay for the hours you play.
</p>

<p align="center">
  <a href="https://github.com/Alchemy-OSS/alchemy/stargazers"><img src="https://shieldcn.dev/github/stars/Alchemy-OSS/alchemy.svg" alt="GitHub stars" /></a>&nbsp;
  <a href="https://github.com/Alchemy-OSS/alchemy/actions/workflows/ci.yml"><img src="https://shieldcn.dev/github/ci/Alchemy-OSS/alchemy.svg?workflow=ci.yml&branch=main" alt="Checks" /></a>&nbsp;
  <a href="https://alchemy.titan.tf"><img src="https://shieldcn.dev/badge/Open-Alchemy-18181B.svg?logo=lucide:rocket&logoColor=white" alt="Open Alchemy" /></a>&nbsp;
  <a href="https://alchemy-docs.titan.tf/docs"><img src="https://shieldcn.dev/badge/Docs-alchemy--docs-0A0A0A.svg?logo=lucide:book-open&logoColor=white" alt="Docs" /></a>&nbsp;
  <a href="https://x.com/amajor_ai"><img src="https://shieldcn.dev/badge/Follow-@amajor__ai.svg?logo=x" alt="Follow @amajor_ai" /></a>&nbsp;
  <a href="./LICENSE"><img src="https://shieldcn.dev/badge/License-AGPL--3.0.svg?logo=opensourceinitiative" alt="AGPL-3.0" /></a>
</p>

## Why Alchemy

Most game server hosts put many servers on one shared box and bill you for every hour of the month,
whether anyone plays or not. Alchemy gives each server a machine of its own and puts it to sleep
when the last player leaves.

- **One machine per server**: every game server gets its own virtual machine, so nobody else's server slows yours down. Production runs on Microsoft Azure; a self-hosted copy can use Azure or Hetzner Cloud.
- **Sleeps when nobody plays**: an empty server shuts its machine down and keeps the world on its disk. Start it again from the panel, the API or a schedule, and pay monthly or by the hour.
- **A full panel on a computer or a phone**: console, files, backups, mods, players and schedules for 77 games, from Minecraft and Team Fortress 2 to Rust and Palworld.
- **Built for agents**: a REST API with an OpenAPI document, an MCP server, a TypeScript SDK and [Agent Skills](https://github.com/Alchemy-OSS/alchemy-skills), so Claude, Cursor or Codex can run your servers for you.
- **The whole business, open source**: sign-up, team members with their own permissions, billing through [Polar](https://polar.sh), email through [useSend](https://usesend.com), Discord alerts and an operator page for the fleet.

## Get started

1. **Use the hosted panel**: on [alchemy.titan.tf](https://alchemy.titan.tf), pick a game, a size and a region, and the server starts a few minutes later. Sign-ups are closed during the preview: [join the waitlist](https://alchemy.titan.tf/signup) to get an email when they open.
2. **Try it on your computer**: with [Bun](https://bun.sh) 1.4.5 and nothing else (no cloud account, Docker or payment provider), run the whole panel against local stand-in game servers:

   ```bash
   bun install && bun run setup   # .env files with generated secrets, a MongoDB binary, typed env
   bun run dev:stack              # MongoDB, a mail inbox, the API and the web app
   bun run seed                   # in a second terminal: demo accounts and a server
   ```

   The panel opens at http://localhost:3001. [Local development](https://alchemy-docs.titan.tf/docs/self-hosting/local-development) has the details.
3. **Run it in production**: follow [Self-hosting](https://alchemy-docs.titan.tf/docs/self-hosting) for the [platform stack](https://alchemy-docs.titan.tf/docs/self-hosting/platform-stack), then add game server machines on [Azure](https://alchemy-docs.titan.tf/docs/self-hosting/azure-nodes) or [Hetzner Cloud](https://alchemy-docs.titan.tf/docs/self-hosting/hetzner-and-alchemy) and set up [configuration](https://alchemy-docs.titan.tf/docs/self-hosting/configuration).

## A look around

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Every game on one page</b>, with a filter by genre and a price from the smallest plan that runs it.<br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/games-dark.jpg" />
        <img src=".github/readme/games-light.jpg" alt="The games page: game servers for 77 games, filtered by genre" />
      </picture>
    </td>
    <td width="50%" valign="top">
      <b>A page for each game</b>, in that game's own style. This is Team Fortress 2.<br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/game-tf2-dark.jpg" />
        <img src=".github/readme/game-tf2-light.jpg" alt="The Team Fortress 2 page" />
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Pricing</b>: one machine per server, monthly or by the hour.<br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/pricing-dark.jpg" />
        <img src=".github/readme/pricing-light.jpg" alt="The pricing page with the Small, Medium and Large plans" />
      </picture>
    </td>
    <td width="50%" valign="top">
      <b>Docs</b> for players, operators and AI agents.<br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset=".github/readme/docs-dark.jpg" />
        <img src=".github/readme/docs-light.jpg" alt="The Alchemy documentation" />
      </picture>
    </td>
  </tr>
</table>

On a phone, the same site with a bottom tab bar:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/phone-home-dark.jpg" />
    <img src=".github/readme/phone-home-light.jpg" alt="The home page on a phone" width="260" />
  </picture>
  &nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/phone-game-tf2-dark.jpg" />
    <img src=".github/readme/phone-game-tf2-light.jpg" alt="The Team Fortress 2 page on a phone" width="260" />
  </picture>
  &nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/readme/phone-docs-dark.jpg" />
    <img src=".github/readme/phone-docs-light.jpg" alt="The docs on a phone" width="260" />
  </picture>
</p>

## Games

77 games, sorted as on the [games page](https://alchemy.titan.tf/games):

| Genre | Games |
| --- | --- |
| Shooters (36) | Action: Source, Arma Reforger, Base Defense, Black Mesa, Counter-Strike 1.6, Counter-Strike 2, Counter-Strike: Condition Zero, Counter-Strike: Source, CS2D, Day of Defeat, Day of Defeat: Source, Day of Infamy, Deathmatch Classic, Dystopia, Fistful of Frags, Half-Life 2: Deathmatch, Half-Life Deathmatch, Half-Life Deathmatch: Source, Half-Life: Opposing Force, Insurgency, Jabroni Brawl: Episode 3, Military Conflict: Vietnam, Natural Selection 2, Natural Selection 2: Combat, Nuclear Option, OpenArena, Operation: Harsh Doorstop, Quake Live, Red Eclipse, Ricochet, StickyBots, Team Fortress 2, Team Fortress Classic, Urban Terror, Warfork, Xonotic |
| Survival (14) | 7 Days to Die, ARK: Survival Evolved, Core Keeper, Day of Dragons, Necesse, Palworld, Project Zomboid, Rising World, Rust, Survive the Nights, Unturned, Valheim, VEIN, Vintage Story |
| Building and sandbox (9) | Avorion, Factorio, Garry's Mod, Luanti, Mindustry, Minecraft: Bedrock Edition, Minecraft: Java Edition, Satisfactory, Terraria |
| Co-op (6) | Barotrauma, BrainBread 2, Killing Floor 2, Left 4 Dead, Left 4 Dead 2, Sven Co-op |
| Melee (3) | Age of Chivalry, Chivalry: Medieval Warfare, Pirates, Vikings and Knights II |
| Sports and racing (3) | IOSoccer, Multi Theft Auto: San Andreas, Project CARS |
| Strategy (2) | Freeciv, OpenTTD |
| Role-playing (4) | Neverwinter Nights: Enhanced Edition, Skyrim Together Reborn, TES3MP (Morrowind Multiplayer), Veloren |

Each game is one typed definition in [`packages/shared`](packages/shared), with its container image,
ports, settings and how to tell that it has started. [Games](https://alchemy-docs.titan.tf/docs/games)
in the docs has the setup notes for each one.

## How it works

```mermaid
flowchart LR
  P[Player] -->|joins| G
  A[You, in the browser<br>or the phone app] --> W[Web panel]
  AI[Your AI agent] -->|API key| API
  W --> API[API<br>accounts, billing, schedules]
  API <-->|one outgoing connection<br>per server| AG
  API -->|creates, stops and<br>deletes machines| C[Microsoft Azure<br>or Hetzner Cloud]
  subgraph VM[One virtual machine per game server]
    AG[Agent] --> G[Game in a container]
    G --- D[(World disk)]
  end
```

- The **agent** on each machine opens one outgoing connection to the API. The console, files and backups travel through it.
- **Sleep** stops the machine and keeps the world disk. On Azure the machine is deallocated, so its compute stops billing; on Hetzner Cloud it is deleted and the volume kept. **Wake** brings the same world back.
- On Hetzner Cloud, a server with the Static IP add-on can be woken by a player joining: a small [waker](https://alchemy-docs.titan.tf/docs/self-hosting/wakers) answers for it while it sleeps.

More in [ARCHITECTURE.md](ARCHITECTURE.md). The repository map and every command are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Contributing

Bug reports, fixes and new game definitions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers
the setup, the checks to run and how the repository is laid out.

## Security

Found a security problem? Report it privately as described in [SECURITY.md](SECURITY.md), never in
a public issue.

## License

Alchemy is open source under the [GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`).
Copyright (C) 2026 A Major Pte. Ltd.

You may use, change and self-host it, also commercially. If you run a changed version as a service for
other people, you must offer those users the source of your version under the same license. The license
text decides, not this summary. See [NOTICE](NOTICE) for the copyright notice, the trademark terms and
third-party components.

The client SDK and CLI in [`packages/sdk`](packages/sdk) and the MCP server in [`packages/mcp`](packages/mcp)
are MIT licensed ([SDK](packages/sdk/LICENSE), [MCP server](packages/mcp/LICENSE)), so programs that only
call the API through them can keep any license.

Minecraft is a trademark of Mojang Synergies AB. NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR
ASSOCIATED WITH MOJANG OR MICROSOFT. Team Fortress 2 and Counter-Strike 2 are trademarks of Valve
Corporation. All other game names and logos belong to their owners and are not licensed by this project.

## Star History

<a href="https://www.star-history.com/#Alchemy-OSS/alchemy&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Alchemy-OSS/alchemy&type=Date&theme=dark" />
    <img alt="Star history" src="https://api.star-history.com/svg?repos=Alchemy-OSS/alchemy&type=Date" />
  </picture>
</a>
