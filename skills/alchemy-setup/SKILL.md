---
name: alchemy-setup
description: Connect an AI agent to Alchemy game server hosting. Covers getting an API key from the dashboard, adding the Alchemy MCP server (@amajorai/alchemy-mcp) to Claude Code, Claude Desktop, Cursor, VS Code, Codex or Windsurf, or using the SDK and CLI (@amajorai/alchemy-sdk), and checking it with a read-only call. Use when the user wants to set up, connect or configure Alchemy for an agent, or when Alchemy tools are missing or fail with a key or address error.
---

# Set up Alchemy for an agent

Alchemy hosts game servers (Minecraft, TF2, CS2 and more). An agent reaches it
through the MCP server, the SDK and CLI, or the REST API. All three read the
same two settings:

- `ALCHEMY_API_KEY` is an API key, starting with `agc_`.
- `ALCHEMY_API_URL` is the address of the Alchemy API, starting with `https://`.

## Rules

- Never ask the user to paste the API key into the chat, and never print it.
  The user puts it in the agent's settings or the environment themselves.
- Start read-only. Leave `ALCHEMY_MCP_ACTIONS` unset unless the user asks for
  changes to their servers.

## 1. Check what is already there

If you have a tool named `list_servers`, call it. If it lists servers, setup is
done. If it fails, go to step 5. If there is no such tool, continue.

## 2. The user creates an API key

Tell the user:

1. Open the Alchemy dashboard, **Account**, **API keys**, **Create key**.
2. Pick only the servers and permissions the agent needs. For read-only use,
   **View console**, **View files**, **Players**, **Backups** and **Schedules**.
   Add **Power** and **Run commands** only to let the agent change servers.
3. Copy the key (shown once). The card **Connect an AI agent** on the same page
   shows the API address and ready config snippets.

**Not on npm yet:** the MCP server and the SDK have no release on npm, so the
install lines in steps 3 and 4 fail for now. Until then, use the REST API: send
the key as `Authorization: Bearer $ALCHEMY_API_KEY` to
`$ALCHEMY_API_URL/api/...`. Every route is described in
`$ALCHEMY_API_URL/api/openapi.json`.

## 3. Add the MCP server

The server runs with `npx -y @amajorai/alchemy-mcp` and needs Node.js 22 or
newer. Pick the user's client and give them the snippet; they fill in the key.

Claude Code (the user runs it in their own terminal):

```bash
claude mcp add --env ALCHEMY_API_URL=https://api.example.com --env ALCHEMY_API_KEY=agc_your_key_here --transport stdio alchemy -- npx -y @amajorai/alchemy-mcp
```

Claude Desktop (`claude_desktop_config.json`), Cursor (`~/.cursor/mcp.json`,
add `"type": "stdio"`) and Windsurf (`mcp_config.json`):

```json
{
  "mcpServers": {
    "alchemy": {
      "command": "npx",
      "args": ["-y", "@amajorai/alchemy-mcp"],
      "env": {
        "ALCHEMY_API_URL": "https://api.example.com",
        "ALCHEMY_API_KEY": "agc_your_key_here"
      }
    }
  }
}
```

VS Code and Codex can keep the key out of the file. See
[references/clients.md](references/clients.md).

Then the user restarts the agent.

## 4. Or use the SDK and CLI

With both variables set in the environment:

```bash
bunx @amajorai/alchemy-sdk servers --json
```

```ts
import { Alchemy } from "@amajorai/alchemy-sdk";
const client = new Alchemy(); // reads ALCHEMY_API_URL and ALCHEMY_API_KEY
console.log(await client.servers.list());
```

## 5. Verify and fix

Make one read-only call (`list_servers` or `alchemy-sdk servers`).

| Error | Fix |
| --- | --- |
| "ALCHEMY_API_KEY is not set" | The key is missing from the `env` block. The user adds it and restarts. |
| "ALCHEMY_API_URL is not set" | The address is missing. The user adds it next to the key. |
| "Alchemy did not accept the API key" | Wrong, revoked or expired key. The user creates a new one. |
| "The API key is not allowed to do this" | The key lacks that permission or server. The user edits the key. |
| The agent can only read | Actions are off. The user adds `"ALCHEMY_MCP_ACTIONS": "1"` to `env` and restarts. |

Docs: /docs/ai-agents/mcp on the Alchemy docs site.
