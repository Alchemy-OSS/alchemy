import { describe, expect, test } from "bun:test";

import {
	AGENT_CLIENTS,
	agentApiUrl,
	agentSnippet,
	KEY_PLACEHOLDER,
	MCP_PACKAGE,
} from "./agent-connect";

const URL = "https://api.example.com";

describe("agentApiUrl", () => {
	test("drops trailing slashes and spaces so the MCP server adds /api itself", () => {
		expect(agentApiUrl(" https://api.example.com/ ")).toBe(URL);
		expect(agentApiUrl("https://api.example.com//")).toBe(URL);
	});
});

describe("agentSnippet", () => {
	test("every client gets the API address, the MCP package and a hint for the key", () => {
		for (const client of AGENT_CLIENTS) {
			const snippet = agentSnippet(client, `${URL}/`);
			expect(snippet.text).toContain(URL);
			expect(snippet.text).not.toContain(`${URL}/`);
			expect(snippet.text).toContain(MCP_PACKAGE);
			expect(snippet.where.length).toBeGreaterThan(0);
			expect(snippet.keyHint.length).toBeGreaterThan(0);
		}
	});

	test("actions stay off in every snippet (read-only by default)", () => {
		for (const client of AGENT_CLIENTS) {
			expect(agentSnippet(client, URL).text).not.toContain(
				"ALCHEMY_MCP_ACTIONS"
			);
		}
	});

	test("JSON snippets parse and hold the server under mcpServers.alchemy", () => {
		for (const client of ["claude-desktop", "cursor", "windsurf"] as const) {
			const parsed = JSON.parse(agentSnippet(client, URL).text);
			expect(parsed.mcpServers.alchemy).toMatchObject({
				args: ["-y", MCP_PACKAGE],
				command: "npx",
				env: { ALCHEMY_API_KEY: KEY_PLACEHOLDER, ALCHEMY_API_URL: URL },
			});
		}
		const cursor = JSON.parse(agentSnippet("cursor", URL).text);
		expect(cursor.mcpServers.alchemy.type).toBe("stdio");
	});

	test("VS Code asks for the key instead of storing it in the file", () => {
		const parsed = JSON.parse(agentSnippet("vscode", URL).text);
		expect(parsed.inputs[0]).toMatchObject({
			id: "alchemy-api-key",
			password: true,
		});
		// VS Code input variable syntax, pointing at the prompt declared above.
		expect(parsed.servers.alchemy.env.ALCHEMY_API_KEY).toBe(
			`\${input:${parsed.inputs[0].id}}`
		);
		expect(agentSnippet("vscode", URL).text).not.toContain(KEY_PLACEHOLDER);
	});

	test("Codex passes the key from the environment and writes no key", () => {
		const { text } = agentSnippet("codex", URL);
		expect(text).toContain('env_vars = ["ALCHEMY_API_KEY"]');
		expect(text).toContain(`ALCHEMY_API_URL = "${URL}"`);
		expect(text).not.toContain(KEY_PLACEHOLDER);
	});

	test("Claude Code is one command with the address filled in", () => {
		const { text } = agentSnippet("claude-code", URL);
		expect(text).toStartWith("claude mcp add ");
		expect(text).toContain(`--env ALCHEMY_API_URL=${URL} `);
		expect(text).toEndWith(`-- npx -y ${MCP_PACKAGE}`);
		expect(text).not.toContain("\n");
	});
});
