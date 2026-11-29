#!/usr/bin/env node
import { Alchemy } from "@amajorai/alchemy-sdk";
import type { AlchemyApi } from "./api";
import {
	ACTIONS_ENV,
	API_KEY_ENV,
	API_URL_ENV,
	ConfigError,
	readConfig,
} from "./config";
import { cleanLine, LIMITS, redact } from "./safety";
import { buildServer, serveStdio } from "./server";
import { createToolbox } from "./tools";
import { VERSION } from "./version";

const HELP = `alchemy-mcp ${VERSION}: MCP server for Alchemy

This program is started by an AI assistant (Claude Desktop, Claude Code,
Cursor), not by hand. It talks to the assistant over stdin and stdout.

Settings, read from the environment only:
  ${API_URL_ENV}        The address of your Alchemy API.
  ${API_KEY_ENV}        Your API key, from the panel under Account, API keys.
  ${ACTIONS_ENV}=1  Let the assistant change things (start, stop, restart,
                         sleep, wake, console commands, backups, file writes).
                         Without it the assistant can only read.

Options:
  -h, --help      Show this help
  -v, --version   Show the version
`;

/** Values that must never be printed. Filled once the key is read. */
const secrets: string[] = [];

/** stdout carries the protocol, so everything for people goes to stderr. */
function say(line: string): void {
	process.stderr.write(`[alchemy-mcp] ${redact(line, secrets)}\n`);
}

function describe(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return cleanLine(message, LIMITS.errorChars);
}

async function main(): Promise<void> {
	const [, , flag] = process.argv;
	if (flag === "--version" || flag === "-v") {
		process.stdout.write(`${VERSION}\n`);
		return;
	}
	if (flag === "--help" || flag === "-h") {
		process.stdout.write(HELP);
		return;
	}
	const config = readConfig(process.env);
	secrets.push(config.apiKey);
	const client = new Alchemy({
		apiKey: config.apiKey,
		baseUrl: config.apiUrl,
		userAgent: `alchemy-mcp/${VERSION}`,
	});
	// Only the routes named in AlchemyApi are reachable from a tool.
	const api: AlchemyApi = client;
	const toolbox = createToolbox({
		actionsEnabled: config.actionsEnabled,
		api,
		log: say,
		secrets,
	});
	await serveStdio(buildServer(toolbox, config.actionsEnabled));
	say(
		`Ready with ${toolbox.tools.length} tools. Actions are ${config.actionsEnabled ? "ON" : `off (set ${ACTIONS_ENV}=1 to turn them on)`}. API ${client.baseUrl}`
	);
}

process.on("uncaughtException", (error) => {
	say(`Stopped by an error: ${describe(error)}`);
	process.exit(1);
});
process.on("unhandledRejection", (error) => {
	say(`Stopped by an error: ${describe(error)}`);
	process.exit(1);
});

main().catch((error: unknown) => {
	say(
		error instanceof ConfigError
			? error.message
			: `Could not start: ${describe(error)}`
	);
	process.exitCode = 1;
});
