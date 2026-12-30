#!/usr/bin/env node
import { parseArgs } from "node:util";
import {
	EXIT_CODES,
	exitCodeFor,
	formatCliError,
	UsageError,
	wantsJson,
} from "./cli-output";
import { Alchemy } from "./client";
import { AlchemyError } from "./errors";
import { API_KEY_ENV, BASE_URL_ENV } from "./http";
import { ACCESS_REMOVED } from "./live";
import type { GameServer, PlanId, PowerAction } from "./types";
import { VERSION } from "./version";

/** The most console lines the API gives in one answer. */
const MAX_LOG_LINES = 5000;
const WHOLE_NUMBER = /^\d+$/;

const HELP = `alchemy-sdk ${VERSION}: Alchemy from the terminal

Usage: alchemy-sdk <command> [server] [arguments] [--json]

  servers                      List your servers
  status <server>              Status, plan, address and live numbers
  start | stop | restart | kill <server>
  sleep <server>               Put the server to sleep
  wake <server> [--wait]       Wake it; --wait returns once the game runs
  cmd <server> <command...>    Run a console command
  logs <server> [-n 50] [-f]   Console lines (1 to ${MAX_LOG_LINES}); -f keeps following
  plan <server> <plan>         Move to another plan (owner key)
  backup <server> [name]       Create a backup

<server> is an id, a name or a subdomain.

Options:
  --json          Print JSON instead of text. This is the default when the
                  output is not a terminal (scripts, pipes, AI agents)
  --api-url URL   Address of your Alchemy API (or ${BASE_URL_ENV})
  -h, --help      Show this help
  -v, --version   Show the version

Set ${BASE_URL_ENV} to the address of your Alchemy API, and
${API_KEY_ENV} to an API key from Account > API keys.

Exit codes:
  ${EXIT_CODES.ok}  Done
  ${EXIT_CODES.apiError}  The API refused or failed, or could not be reached
  ${EXIT_CODES.usage}  Wrong command line or a missing setting; nothing was sent
  ${EXIT_CODES.approvalRequired}  A person must approve or pay first; the error holds the link

With JSON output an error is one document on stdout:
  { "error": { "code": "...", "message": "...", "next": "...", "link": "..." } }
"next" (what to do instead) and "link" (to approve or pay) are left out
when there is none.`;

const POWER_COMMANDS: Record<string, PowerAction> = {
	kill: "kill",
	restart: "restart",
	start: "start",
	stop: "stop",
};
const MEBIBYTE = 1024 * 1024;

interface Context {
	args: string[];
	client: Alchemy;
	flags: { follow: boolean; json: boolean; lines: number; wait: boolean };
}

function print(context: Context, text: string, json: unknown): void {
	console.log(context.flags.json ? JSON.stringify(json, null, 2) : text);
}

async function resolveServer(
	client: Alchemy,
	reference: string | undefined
): Promise<GameServer> {
	if (!reference) {
		throw new UsageError("Which server? Give an id, a name or a subdomain.");
	}
	const servers = await client.servers.list();
	const wanted = reference.toLowerCase();
	const matches = servers.filter(
		(server) =>
			server.id === reference ||
			server.slug === wanted ||
			server.subdomain === wanted ||
			server.name.toLowerCase() === wanted
	);
	if (matches.length === 1 && matches[0]) {
		return matches[0];
	}
	throw new UsageError(
		matches.length === 0
			? `No server matches "${reference}". Run "alchemy-sdk servers".`
			: `"${reference}" matches ${matches.length} servers; use the id.`
	);
}

function row(server: GameServer): string {
	return [
		server.id,
		server.name.padEnd(24),
		server.status.padEnd(12),
		server.planId.padEnd(9),
		server.connectAddress ?? "",
	].join("  ");
}

async function listServers(context: Context): Promise<void> {
	const servers = await context.client.servers.list();
	print(
		context,
		servers.length > 0 ? servers.map(row).join("\n") : "No servers.",
		servers
	);
}

async function showStatus(context: Context): Promise<void> {
	const server = await resolveServer(context.client, context.args[0]);
	const live =
		server.status === "active"
			? await context.client.servers.stats(server.id)
			: null;
	const lines = [
		`${server.name} (${server.id})`,
		`status   ${server.status}${live ? `, game ${live.state}` : ""}`,
		`plan     ${server.planId}`,
		`address  ${server.connectAddress ?? "none yet"}`,
	];
	if (live?.stats) {
		const { memoryBytes, memoryLimitBytes, players } = live.stats;
		lines.push(
			`memory   ${Math.round(memoryBytes / MEBIBYTE)} of ${Math.round(memoryLimitBytes / MEBIBYTE)} MiB`
		);
		if (players) {
			lines.push(`players  ${players.online} of ${players.max}`);
		}
	}
	print(context, lines.join("\n"), { server, ...live });
}

async function wake(context: Context): Promise<void> {
	const server = await resolveServer(context.client, context.args[0]);
	let result = await context.client.servers.wake(server.id);
	if (context.flags.wait) {
		result = await context.client.servers.waitFor(
			server.id,
			({ powerState, status }) =>
				status === "active" && powerState === "running"
		);
	}
	print(context, `${result.name} is ${result.status}`, result);
}

async function logs(context: Context): Promise<void> {
	const server = await resolveServer(context.client, context.args[0]);
	if (!context.flags.follow) {
		const lines = await context.client.servers.console(server.id, {
			lines: context.flags.lines,
		});
		print(context, lines.join("\n"), lines);
		return;
	}
	// JSON: one object per line, so a reader can act on each as it comes.
	const write = (lines: string[]) =>
		console.log(
			context.flags.json ? JSON.stringify({ lines }) : lines.join("\n")
		);
	let refused = false;
	const live = context.client.servers.connect(server.id, {
		console: ({ lines }) => write(lines),
		init: ({ consoleLines }) => write(consoleLines.slice(-context.flags.lines)),
		onClose: ({ code }) => {
			refused = code === ACCESS_REMOVED;
		},
		onError: () => console.error("Connection lost, retrying..."),
	});
	process.once("SIGINT", () => live.close());
	await live.closed;
	if (refused) {
		throw new AlchemyError(
			`The API key has no access to ${server.name} any more`
		);
	}
}

async function run(command: string, context: Context): Promise<void> {
	const { args, client } = context;
	const power = POWER_COMMANDS[command];
	if (power) {
		const server = await resolveServer(client, args[0]);
		await client.servers.power(server.id, power);
		print(context, `Sent ${power} to ${server.name}`, { ok: true });
		return;
	}
	switch (command) {
		case "servers":
			return await listServers(context);
		case "status":
			return await showStatus(context);
		case "wake":
			return await wake(context);
		case "logs":
			return await logs(context);
		case "sleep": {
			const server = await resolveServer(client, args[0]);
			const result = await client.servers.hibernate(server.id);
			return print(context, `${result.name} is ${result.status}`, result);
		}
		case "cmd": {
			const server = await resolveServer(client, args[0]);
			const text = args.slice(1).join(" ");
			if (!text) {
				throw new UsageError(
					"Which command? alchemy-sdk cmd <server> <command>"
				);
			}
			await client.servers.command(server.id, text);
			return print(context, `Sent to ${server.name}`, { ok: true });
		}
		case "plan": {
			const server = await resolveServer(client, args[0]);
			if (!args[1]) {
				throw new UsageError("Which plan? alchemy-sdk plan <server> <plan>");
			}
			const result = await client.servers.changePlan(
				server.id,
				args[1] as PlanId
			);
			return print(
				context,
				`${server.name} moves to ${args[1]} (${result.apply})`,
				result
			);
		}
		case "backup": {
			const server = await resolveServer(client, args[0]);
			const result = await client.backups.create(server.id, {
				name: args[1] ?? `cli-${new Date().toISOString().slice(0, 16)}`,
			});
			return print(context, `Backup ${result.id} started`, result);
		}
		default:
			throw new UsageError(`Unknown command "${command}".`);
	}
}

/** The value of `-n`; anything the API would refuse is a usage error. */
function lineCount(value: string): number {
	const lines = WHOLE_NUMBER.test(value) ? Number(value) : 0;
	if (lines < 1 || lines > MAX_LOG_LINES) {
		throw new UsageError(
			`-n takes a whole number from 1 to ${MAX_LOG_LINES}, not "${value}".`
		);
	}
	return lines;
}

function parseCommandLine(argv: string[]) {
	try {
		return parseArgs({
			allowPositionals: true,
			args: argv,
			options: {
				"api-url": { type: "string" },
				follow: { default: false, short: "f", type: "boolean" },
				help: { default: false, short: "h", type: "boolean" },
				json: { default: false, type: "boolean" },
				lines: { default: "50", short: "n", type: "string" },
				version: { default: false, short: "v", type: "boolean" },
				wait: { default: false, type: "boolean" },
			},
		});
	} catch (error) {
		// An unknown option or a missing value: nothing is sent.
		throw new UsageError(
			error instanceof Error ? error.message : String(error)
		);
	}
}

async function main(argv: string[]): Promise<number> {
	const { positionals, values } = parseCommandLine(argv);
	const [command, ...args] = positionals;
	if (values.version) {
		console.log(VERSION);
		return EXIT_CODES.ok;
	}
	if (values.help) {
		console.log(HELP);
		return EXIT_CODES.ok;
	}
	if (!command) {
		throw new UsageError('Which command? For example "alchemy-sdk servers".');
	}
	const baseUrl = (values["api-url"] ?? process.env[BASE_URL_ENV] ?? "").trim();
	if (baseUrl === "") {
		throw new UsageError(
			`Set ${BASE_URL_ENV} or pass --api-url: the address of your Alchemy API.`
		);
	}
	const client = new Alchemy({
		baseUrl,
		userAgent: "alchemy-cli",
	});
	if (!client.authenticated) {
		throw new UsageError(
			`Set ${API_KEY_ENV} to an API key (panel: Account > API keys).`
		);
	}
	await run(command, {
		args,
		client,
		flags: {
			follow: values.follow,
			json: wantsJson(values.json, process.stdout.isTTY),
			lines: lineCount(values.lines),
			wait: values.wait,
		},
	});
	return EXIT_CODES.ok;
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	const json = wantsJson(process.argv.includes("--json"), process.stdout.isTTY);
	const { stream, text } = formatCliError(error, json);
	if (stream === "stdout") {
		console.log(text);
	} else {
		console.error(text);
	}
	process.exitCode = exitCodeFor(error);
}
