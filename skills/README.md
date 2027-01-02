<p align="center">
  <a href="https://alchemy.titan.tf">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-skills/main/.github/banner-dark.png" />
      <img src="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-skills/main/.github/banner.png" alt="Alchemy Skills: teach your AI agent to run game servers. The five skills: setup, deploy server, manage server, troubleshoot and self-host" width="100%" />
    </picture>
  </a>
</p>

<h1 align="center">Alchemy Skills</h1>

<p align="center">
  Teach Claude Code, Codex, Cursor and other AI agents to set up, run and repair game servers on Alchemy.
</p>

<p align="center">
  <a href="https://alchemy-docs.titan.tf/docs/ai-agents/skills"><img src="https://shieldcn.dev/badge/Read-the_docs-18181B.svg?logo=lucide:book-open&logoColor=white" alt="Read the docs" /></a>&nbsp;
  <a href="https://github.com/Alchemy-OSS/alchemy/blob/main/LICENSE"><img src="https://shieldcn.dev/badge/License-AGPL--3.0.svg?logo=opensourceinitiative" alt="AGPL-3.0" /></a>
</p>

## Install

With the [skills](https://github.com/vercel-labs/skills) installer, from your
project folder:

```bash
npx skills add Alchemy-OSS/alchemy-skills
```

One skill only:

```bash
npx skills add Alchemy-OSS/alchemy-skills --skill alchemy-setup
```

Add `-g` to install for every project. By hand, copy a skill folder into your
agent's skills folder, for Claude Code `~/.claude/skills/<skill-name>/` (every
project) or `.claude/skills/<skill-name>/` (one project).

## First example

The `alchemy-self-host` skill needs no account and no key. Ask your agent:

```text
Run Alchemy on my computer.
```

For servers on [alchemy.titan.tf](https://alchemy.titan.tf), start with "Set up
Alchemy" and have an API key ready, from **Account → API keys** in the panel.

## The skills

Each folder is one skill in the open
[Agent Skills format](https://agentskills.io/specification): a `SKILL.md` with
YAML front matter (`name`, `description`) and the instructions, plus optional
`references/`.

| Skill | What it teaches the agent |
| --- | --- |
| [alchemy-setup](alchemy-setup/SKILL.md) | Get an API key, connect the MCP server or the SDK, check it with a read-only call. |
| [alchemy-deploy-server](alchemy-deploy-server/SKILL.md) | Choose game, plan and region, create the server, wait until it is ready, hand back the address. |
| [alchemy-manage-server](alchemy-manage-server/SKILL.md) | Start, stop, sleep, wake, console commands, backups, schedules, files and mods. |
| [alchemy-troubleshoot](alchemy-troubleshoot/SKILL.md) | Crashes, logs, players who cannot join, error codes. |
| [alchemy-self-host](alchemy-self-host/SKILL.md) | Run Alchemy yourself, locally or on Hetzner. |

## Rules every skill follows

- The API key comes from the agent's settings or the environment
  (`ALCHEMY_API_KEY`). A skill never asks for it in the chat.
- Read-only first. Changes only when the user asks for them.
- Nothing is bought without showing the quote and getting the user's yes.
  Prices come from Alchemy, never from a skill.

## For maintainers

Every tool name, error code, environment variable, CLI command and permission
a skill writes in code must be listed in [tool-names.txt](tool-names.txt).
Check the skills with:

```bash
bun test scripts/check-skills.test.ts
```

The test checks the front matter against the spec (name equals the folder,
description at most 1024 characters), refuses em dashes and trial wording, and
checks the list against `packages/mcp`, `packages/sdk` and `packages/shared`
once those are in the tree. Names marked `pending:` come from work on other
branches and are checked once that code is merged.

The published copy is the public repository `Alchemy-OSS/alchemy-skills`
(the five skill folders under `skills/`, with its own README). Update it
when a skill here changes: the install commands above read that copy.

Full guide: [Agent skills](https://alchemy-docs.titan.tf/docs/ai-agents/skills) in the docs.
