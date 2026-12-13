# Alchemy Agent Skills

Skills that teach an AI agent (Claude Code, Codex, Cursor and others) how to
work with Alchemy game server hosting. Each folder is one skill in the open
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

Full guide: /docs/ai-agents/skills on the Alchemy docs site.
