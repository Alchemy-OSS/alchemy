/**
 * Account, API keys: the "Connect an AI agent" card. Builds the MCP server
 * config for each agent client with the API address filled in. The key is
 * never put in a snippet: every snippet holds the placeholder below, and the
 * card says where the person pastes their key.
 *
 * Package, command and variable names come from packages/mcp (config.ts and
 * README) on eng/sdk 7d41534.
 */

export const MCP_PACKAGE = "@amajorai/alchemy-mcp";
/** Set to true with the first release on npm (#58): until then npx finds nothing. */
export const MCP_ON_NPM = false as boolean;
export const KEY_PLACEHOLDER = "agc_your_key_here";

export const AGENT_CLIENTS = [
	"claude-code",
	"claude-desktop",
	"cursor",
	"vscode",
	"codex",
	"windsurf",
] as const;
export type AgentClient = (typeof AGENT_CLIENTS)[number];

export interface AgentSnippet {
	/** Where the person pastes the key. */
	keyHint: string;
	label: string;
	/** Code block language, for display only. */
	language: "bash" | "json" | "toml";
	text: string;
	/** Where the snippet goes, in plain words. */
	where: string;
}

const TRAILING_SLASHES = /\/+$/;

/** The API address agents use: no trailing slash, no `/api` path. */
export function agentApiUrl(serverUrl: string): string {
	return serverUrl.trim().replace(TRAILING_SLASHES, "");
}

function mcpServersJson(apiUrl: string, withType: boolean): string {
	const server = {
		...(withType ? { type: "stdio" } : {}),
		args: ["-y", MCP_PACKAGE],
		command: "npx",
		env: {
			ALCHEMY_API_KEY: KEY_PLACEHOLDER,
			ALCHEMY_API_URL: apiUrl,
		},
	};
	return JSON.stringify({ mcpServers: { alchemy: server } }, null, 2);
}

/** VS Code prompts for the key through this input and keeps it secret. */
const VSCODE_KEY_INPUT = "alchemy-api-key";

const JSON_KEY_HINT = `Replace ${KEY_PLACEHOLDER} with your key in the file.`;

/** The config snippet for one client, with `serverUrl` filled in. */
export function agentSnippet(
	client: AgentClient,
	serverUrl: string
): AgentSnippet {
	const apiUrl = agentApiUrl(serverUrl);
	switch (client) {
		case "claude-code":
			return {
				keyHint: `Replace ${KEY_PLACEHOLDER} with your key before you run it.`,
				label: "Claude Code",
				language: "bash",
				text: `claude mcp add --env ALCHEMY_API_URL=${apiUrl} --env ALCHEMY_API_KEY=${KEY_PLACEHOLDER} --transport stdio alchemy -- npx -y ${MCP_PACKAGE}`,
				where: "Run this in your terminal.",
			};
		case "claude-desktop":
			return {
				keyHint: JSON_KEY_HINT,
				label: "Claude Desktop",
				language: "json",
				text: mcpServersJson(apiUrl, false),
				where:
					"Settings, Developer, Edit Config, then add this to claude_desktop_config.json.",
			};
		case "cursor":
			return {
				keyHint: JSON_KEY_HINT,
				label: "Cursor",
				language: "json",
				text: mcpServersJson(apiUrl, true),
				where: "Add this to ~/.cursor/mcp.json.",
			};
		case "vscode":
			return {
				keyHint:
					"VS Code asks for your key the first time the server starts and keeps it in its secret storage.",
				label: "VS Code",
				language: "json",
				text: JSON.stringify(
					{
						inputs: [
							{
								description: "Alchemy API key (starts with agc_)",
								id: VSCODE_KEY_INPUT,
								password: true,
								type: "promptString",
							},
						],
						servers: {
							alchemy: {
								args: ["-y", MCP_PACKAGE],
								command: "npx",
								env: {
									ALCHEMY_API_KEY: `\${input:${VSCODE_KEY_INPUT}}`,
									ALCHEMY_API_URL: apiUrl,
								},
								type: "stdio",
							},
						},
					},
					null,
					2
				),
				where:
					"Command palette, MCP: Open User Configuration, then add this to mcp.json.",
			};
		case "codex":
			return {
				keyHint:
					"Set ALCHEMY_API_KEY to your key in your shell profile. Codex passes it on, so it is not written in this file.",
				label: "Codex",
				language: "toml",
				text: [
					"[mcp_servers.alchemy]",
					'command = "npx"',
					`args = ["-y", "${MCP_PACKAGE}"]`,
					'env_vars = ["ALCHEMY_API_KEY"]',
					"",
					"[mcp_servers.alchemy.env]",
					`ALCHEMY_API_URL = "${apiUrl}"`,
				].join("\n"),
				where: "Add this to ~/.codex/config.toml.",
			};
		case "windsurf":
			return {
				keyHint: JSON_KEY_HINT,
				label: "Windsurf",
				language: "json",
				text: mcpServersJson(apiUrl, false),
				where:
					"Open Windsurf's MCP settings, edit the raw config (mcp_config.json) and add this.",
			};
		default:
			throw new Error(`Unknown agent client: ${client satisfies never}`);
	}
}
