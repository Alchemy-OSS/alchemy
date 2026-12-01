import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { serverInstructions, type Toolbox } from "./tools";
import { VERSION } from "./version";

/**
 * The only file that knows the MCP SDK. It hands the tools of a
 * {@link Toolbox} to the protocol and adds no rule of its own.
 */
export function buildServer(
	toolbox: Toolbox,
	actionsEnabled: boolean,
	purchasesEnabled = false
): McpServer {
	const server = new McpServer(
		{ name: "alchemy", version: VERSION },
		{ instructions: serverInstructions(actionsEnabled, purchasesEnabled) }
	);
	for (const tool of toolbox.tools) {
		const takesArguments = Object.keys(tool.input).length > 0;
		server.registerTool(
			tool.name,
			{
				annotations: {
					destructiveHint: tool.destructive,
					idempotentHint: tool.idempotent,
					openWorldHint: true,
					readOnlyHint: tool.kind === "read",
				},
				description: tool.description,
				inputSchema: tool.input,
				title: tool.title,
			},
			async (args: unknown) => {
				const answer = await toolbox.call(
					tool.name,
					takesArguments ? args : {}
				);
				return {
					content: [{ text: answer.text, type: "text" as const }],
					isError: answer.isError,
				};
			}
		);
	}
	return server;
}

/** Talk to the client over stdin and stdout until it closes the pipe. */
export async function serveStdio(server: McpServer): Promise<void> {
	await server.connect(new StdioServerTransport());
}
