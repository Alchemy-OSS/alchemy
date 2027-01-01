# MCP config per client

Replace `https://api.example.com` with the user's API address. The user, not
the agent, puts the key in.

**Not on npm yet:** the MCP server has no release on npm, so these settings do
not work for now. Until then, use the REST API as described in step 2 of the
skill.

## VS Code

Command palette, **MCP: Open User Configuration**. VS Code asks for the key on
first start and stores it securely:

```json
{
  "inputs": [
    {
      "type": "promptString",
      "id": "alchemy-api-key",
      "description": "Alchemy API key (starts with agc_)",
      "password": true
    }
  ],
  "servers": {
    "alchemy": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@amajorai/alchemy-mcp"],
      "env": {
        "ALCHEMY_API_URL": "https://api.example.com",
        "ALCHEMY_API_KEY": "${input:alchemy-api-key}"
      }
    }
  }
}
```

## Codex

`~/.codex/config.toml`. `env_vars` passes the key from the user's environment:

```toml
[mcp_servers.alchemy]
command = "npx"
args = ["-y", "@amajorai/alchemy-mcp"]
env_vars = ["ALCHEMY_API_KEY"]

[mcp_servers.alchemy.env]
ALCHEMY_API_URL = "https://api.example.com"
```

Or in one command:

```bash
codex mcp add alchemy --env ALCHEMY_API_URL=https://api.example.com --env ALCHEMY_API_KEY=agc_your_key_here -- npx -y @amajorai/alchemy-mcp
```

## Cursor

`~/.cursor/mcp.json` for every project, or `.cursor/mcp.json` in one project
(not one other people can read):

```json
{
  "mcpServers": {
    "alchemy": {
      "type": "stdio",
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

## Turning actions on

Add `"ALCHEMY_MCP_ACTIONS": "1"` to `env` (Claude Code
`--env ALCHEMY_MCP_ACTIONS=1`) and restart. Only when the user asks for it.
