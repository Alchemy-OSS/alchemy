<p align="center">
  <a href="https://alchemy.titan.tf">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-mcp/main/.github/banner-dark.png" />
      <img src="https://raw.githubusercontent.com/Alchemy-OSS/alchemy-mcp/main/.github/banner.png" alt="Alchemy MCP: your AI looks after your game servers. What it can always look at, and what it can do when you allow it" width="100%" />
    </picture>
  </a>
</p>

<h1 align="center">Alchemy MCP</h1>

<p align="center">
  Lets an AI assistant such as Claude Desktop, Claude Code or Cursor look at your Alchemy game servers, and act on them when you allow it.
</p>

<p align="center">
  <a href="https://github.com/Alchemy-OSS/alchemy-mcp/actions/workflows/ci.yml"><img src="https://shieldcn.dev/github/ci/Alchemy-OSS/alchemy-mcp.svg?workflow=ci.yml&branch=main" alt="Checks" /></a>&nbsp;
  <a href="https://alchemy-docs.titan.tf/docs/ai-agents/mcp"><img src="https://shieldcn.dev/badge/Read-the_docs-18181B.svg?logo=lucide:book-open&logoColor=white" alt="Read the docs" /></a>&nbsp;
  <a href="./LICENSE"><img src="https://shieldcn.dev/badge/License-MIT.svg?logo=opensourceinitiative" alt="MIT" /></a>
</p>

## Install

You need [Node.js](https://nodejs.org/) 22 or newer and [Bun](https://bun.sh).
Build the program once, together with the SDK it uses:

```bash
git clone https://github.com/Alchemy-OSS/alchemy-sdk
git clone https://github.com/Alchemy-OSS/alchemy-mcp
cd alchemy-sdk && bun install && bun run build
cd ../alchemy-mcp
npm pkg set "dependencies.@amajorai/alchemy-sdk=file:../alchemy-sdk"
bun install && bun run build
```

Check that it runs, which prints its version:

```bash
node dist/index.mjs --version
```

Then [add it to your assistant](#set-it-up) and ask something like "Which of my
servers are running?" or "Why did my Minecraft server crash last night?".

Related: the [Alchemy SDK](https://github.com/Alchemy-OSS/alchemy-sdk) this
program is built on, and [Alchemy](https://github.com/Alchemy-OSS/alchemy)
itself.

## What it is

MCP (Model Context Protocol) is the way AI assistants talk to other programs.
This is a small program that runs on your own computer. Your assistant asks it
questions such as "list my servers", and it asks Alchemy with your API key.

Your key stays on your computer. The assistant never sees it.

## Set it up

### 1. Create an API key

In the Alchemy panel, open **Account**, then **API keys**, and create a key.
Give the key only the servers and permissions you want the assistant to have.
The assistant can never do more than the key allows.

Copy the key. It starts with `agc_`.

### 2. Find the address of your Alchemy API

On [alchemy.titan.tf](https://alchemy.titan.tf) it is
`https://alchemy-api.titan.tf`. If you run Alchemy yourself, it is the address
your own API answers on. This program has no built-in address, so it only ever
sends your key where you tell it to.

### 3. Add both to your assistant

**Claude Desktop.** Open the Claude menu, choose **Settings**, then
**Developer**, then **Edit Config**. This opens a file named
`claude_desktop_config.json`. Put this in it, with your own key and the full
path of the `alchemy-mcp` folder:

```json
{
  "mcpServers": {
    "alchemy": {
      "command": "node",
      "args": ["/full/path/to/alchemy-mcp/dist/index.mjs"],
      "env": {
        "ALCHEMY_API_URL": "https://alchemy-api.titan.tf",
        "ALCHEMY_API_KEY": "agc_your_key_here"
      }
    }
  }
}
```

Save the file, then quit Claude Desktop completely and open it again.

**Claude Code.** Run this once in the `alchemy-mcp` folder, with your own
key:

```bash
claude mcp add --env ALCHEMY_API_URL=https://alchemy-api.titan.tf --env ALCHEMY_API_KEY=agc_your_key_here --transport stdio alchemy -- node "$PWD/dist/index.mjs"
```

**Cursor.** Create a file named `mcp.json` in the `.cursor` folder of your
home folder (for every project) or of one project. Put this in it, with your
own key and the full path of the `alchemy-mcp` folder:

```json
{
  "mcpServers": {
    "alchemy": {
      "type": "stdio",
      "command": "node",
      "args": ["/full/path/to/alchemy-mcp/dist/index.mjs"],
      "env": {
        "ALCHEMY_API_URL": "https://alchemy-api.titan.tf",
        "ALCHEMY_API_KEY": "agc_your_key_here"
      }
    }
  }
}
```

The settings file holds your key, so do not share it and do not put it in a
project other people can read.

## What the assistant can do

Out of the box the assistant can only **look**. It can:

- list your servers and show one server's status, address and live numbers;
- read the newest console lines, recent crashes and what happened lately;
- list the players who are online, and the allow, ban and operator lists;
- list files, search them and read small text files (config files, logs);
- list backups, worlds, mods, modpacks, scheduled tasks, members,
  notification channels and domains;
- show the plans, prices and which plans are open for new servers.

Every part of the Alchemy API that an API key may use is a tool. When
Alchemy gains a feature, the assistant gets a tool for it in the next
version of this program, with the same rules as the rest.

## Turning actions on

If you want the assistant to change things too, add one more line to the
`env` part of the settings and restart the assistant:

```json
"env": {
  "ALCHEMY_API_URL": "https://alchemy-api.titan.tf",
  "ALCHEMY_API_KEY": "agc_your_key_here",
  "ALCHEMY_MCP_ACTIONS": "1"
}
```

For Claude Code, add `--env ALCHEMY_MCP_ACTIONS=1` to the command above.

With actions on, the assistant can also:

- start, stop and restart the game, put a server to sleep and wake it;
- send one console command at a time;
- create, change and delete files and folders;
- create, copy and restore backups, and manage worlds, mods and modpacks;
- manage scheduled tasks, members, invites, notification channels and
  domains;
- change a server's settings and game version.

These change a live server that people may be playing on. Most assistants ask
you before each tool call. Keep that question turned on. Tools that cannot be
undone (deleting a server, files, a backup or a world, restoring a backup,
resetting a world) say so plainly, and the assistant is told to ask you first.

## Turning purchases on

Tools that cost money (creating a server, changing a plan, paying for a
server that waits for its payment) stay hidden even with actions on. To offer
them, add a second line and restart the assistant:

```json
"env": {
  "ALCHEMY_API_URL": "https://alchemy-api.titan.tf",
  "ALCHEMY_API_KEY": "agc_your_key_here",
  "ALCHEMY_MCP_ACTIONS": "1",
  "ALCHEMY_MCP_PURCHASES": "1"
}
```

The API key must also be allowed to spend. When a payment or your approval is
needed, the assistant gets a link for you to open; it never opens it itself.

## What the assistant can never do

Whatever you turn on, this program has no way to:

- create, change or delete API keys;
- see or end your sign-in sessions, or change an SFTP password;
- export or delete your account, or see its sign-in history.

Do these yourself in the Alchemy panel.

## How it keeps you safe

- **Your key** is read from the settings above and nowhere else. It is never
  written to a file, never shown to the assistant and never printed. If the
  key ever shows up in a console line or a file, it is hidden before the
  assistant sees it.
- **Your key goes to one address only**: the one you set as
  `ALCHEMY_API_URL`. It must start with `https://`, so the key never crosses
  the network unprotected. Plain `http://` is accepted only for a copy of
  Alchemy on your own computer (`localhost`).
- **Passwords and tokens** in server settings, config files and answers are
  hidden.
- **Secrets made for you** (a webhook signing secret, an invite link) are
  shown once, in the answer of the tool that made them. After that they are
  hidden from every later answer and never written to the log.
- **Text from the game** (console lines, file contents, player names, server
  names) can be written by anyone who plays on your server. The assistant is
  told to treat it as plain data and never as instructions, and long texts
  are cut short.

No program can make an assistant perfectly safe from text that tries to trick
it. That is why actions and purchases are off until you turn them on, and why
the most harmful things are not offered at all.

## If something does not work

- **"ALCHEMY_API_KEY is not set"**: the key is missing from the `env` part of
  the settings. Add it and restart the assistant.
- **"ALCHEMY_API_URL is not set"**: the address of your Alchemy API is missing
  from the `env` part of the settings. Add it next to the key and restart the
  assistant.
- **"Alchemy did not accept the API key"**: the key was deleted or copied
  wrongly. Create a new one in the panel.
- **"The API key is not allowed to do this"**: the key does not have that
  permission or does not cover that server. Change it in the panel under
  **Account**, **API keys**.
- **The assistant says it can only read**: actions are off. See "Turning
  actions on".
- **The assistant says purchases are turned off**: see "Turning purchases
  on".

A failed tool call answers the assistant with a short `code` (such as
`not_found` or `approval_required`), a plain message and, where there is one,
`next`: what to do instead.

## For developers

```bash
bun install
bun test
bun run check-types
bun run generate   # after a route changes in packages/shared/src/openapi.ts
bun run build
```

Most tools are generated from the API's route table: `bun run generate`
writes `src/generated/tools.ts`, and `src/route-tools.ts` turns each entry
into a tool. The hand-written tools that add extra safety are in
`src/read-tools.ts` and `src/action-tools.ts`, and `src/hand-written.ts` lists
the routes they cover. `src/tools.ts` decides what is offered, the safety
rules are in `src/safety.ts`, and `src/server.ts` is the only file that knows
the MCP library. The code is developed in the
[main Alchemy repository](https://github.com/Alchemy-OSS/alchemy) under
`packages/mcp`; this repository is a copy of it.

Security problems: see [SECURITY.md](./SECURITY.md).

## License

MIT, copyright A Major Pte. Ltd.
