#!/usr/bin/env node
import { parseArgs } from "node:util";
import { Alchemy } from "./client";
import { AlchemyError, ApiError } from "./errors";
import { API_KEY_ENV, BASE_URL_ENV } from "./http";
import type { GameServer, PlanId, PowerAction } from "./types";
import { VERSION } from "./version";

const HELP = `alchemy-sdk ${VERSION}: Alchemy from the terminal

Usage: alchemy-sdk <command> [server] [arguments] [--json]

  servers                      List your servers
  status <server>              Status, plan, address and live numbers
  start | stop | restart | kill <server>
  sleep <server>               Put the server to sleep
  wake <server> [--wait]       Wake it; --wait returns once it is up
  cmd <server> <command...>    Run a console command
  logs <server> [-n 50] [-f]   Console lines; -f keeps following
  plan <server> <plan>         Move to another plan (owner key)
  backup <server> [name]       Create a backup

<server> is an id, a name or a subdomain.

Options:
  --json          Print JSON instead of text
  --api-url URL   Address of your Alchemy API (or ${BASE_URL_ENV})
  -h, --help      Show this help
  -v, --version   Show the version

Set ${BASE_URL_ENV} to the address of your Alchemy API, and
${API_KEY_ENV} to an API key from Account > API keys.`;

const POWER_COMMANDS: Record<string, PowerAction> = {
	kill: "kill",
	restart: "restart",
	start: "start",
	stop: "stop",
};
const MEBIBYTE = 1024 * 1024;

class UsageError extends Error {}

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
		result = await context.client.servers.waitFor(server.id, "active");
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
	const live = context.client.servers.connect(server.id, {
		console: ({ lines }) => console.log(lines.join("\n")),
		init: ({ consoleLines }) =>
			console.log(consoleLines.slice(-context.flags.lines).join("\n")),
		onError: () => console.error("Connection lost, retrying..."),
	});
	process.once("SIGINT", () => live.close());
	await live.closed;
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
			throw new UsageError(`Unknown command "${command}".\n\n${HELP}`);
	}
}

async function main(argv: string[]): Promise<number> {
	const { positionals, values } = parseArgs({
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
	const [command, ...args] = positionals;
	if (values.version) {
		console.log(VERSION);
		return 0;
	}
	if (values.help || !command) {
		console.log(HELP);
		return command || values.help ? 0 : 1;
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
			json: values.json,
			lines: Math.max(1, Number.parseInt(values.lines, 10) || 50),
			wait: values.wait,
		},
	});
	return 0;
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	if (error instanceof ApiError) {
		console.error(`Error: ${error.message}`);
		process.exitCode = error.status === 401 || error.status === 403 ? 3 : 1;
	} else if (error instanceof UsageError || error instanceof AlchemyError) {
		console.error(error.message);
		process.exitCode = 2;
	} else {
		throw error;
	}
}
