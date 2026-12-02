import { z } from "zod";
import { RefusedError } from "./refusal";
import { HIDDEN, LIMITS } from "./safety";
import {
	define,
	ENUM_CHARS,
	filePath,
	hasControlCharacters,
	type InternalTool,
	line,
	normalizePath,
	serverId,
} from "./tool-kit";

/**
 * The hand-written action tools, offered only with `ALCHEMY_MCP_ACTIONS=1`.
 * They check what they send (one-line commands, file size, hidden secret
 * values) before the API sees it.
 */

type PowerMethod = "restart" | "start" | "stop";

function powerTool(
	method: PowerMethod,
	title: string,
	description: string
): InternalTool {
	return define({
		description,
		idempotent: method !== "restart",
		input: { serverId },
		kind: "action",
		name: `${method}_server`,
		async run(args, { api }) {
			await api.servers[method](args.serverId);
			return {
				data: {
					ok: true,
					result: `Alchemy was asked to ${method} the game. Use get_server to see the new state.`,
				},
				untrusted: [],
			};
		},
		title,
	});
}

function statusAfter(answer: unknown): string | null {
	const status =
		typeof answer === "object" && answer !== null
			? (answer as { status?: unknown }).status
			: undefined;
	return line(status, ENUM_CHARS);
}

export const ACTION_TOOLS: InternalTool[] = [
	powerTool(
		"start",
		"Start the game",
		"CHANGES THE SERVER: starts the game on a server that is awake but stopped. A sleeping server must be woken with wake_server instead."
	),
	powerTool(
		"stop",
		"Stop the game",
		"CHANGES THE SERVER: stops the game. Every player is disconnected until it is started again. The files are kept."
	),
	powerTool(
		"restart",
		"Restart the game",
		"CHANGES THE SERVER: stops the game and starts it again. Every player is disconnected for a short time."
	),
	define({
		description:
			"CHANGES THE SERVER: puts the server to sleep. The machine is removed, every player is disconnected, and nobody can join until it is woken. The files are kept.",
		idempotent: true,
		input: { serverId },
		kind: "action",
		name: "sleep_server",
		async run(args, { api }) {
			const answer = await api.servers.hibernate(args.serverId);
			return {
				data: {
					ok: true,
					result:
						"Alchemy was asked to put the server to sleep. Use get_server to see the new state.",
					status: statusAfter(answer),
				},
				untrusted: [],
			};
		},
		title: "Put the server to sleep",
	}),
	define({
		description:
			"CHANGES THE SERVER: wakes a sleeping server. A machine is created and the game starts, which takes a while. With usage billing the running price applies again from that moment (see get_plans).",
		idempotent: true,
		input: { serverId },
		kind: "action",
		name: "wake_server",
		async run(args, { api }) {
			const answer = await api.servers.wake(args.serverId);
			return {
				data: {
					ok: true,
					result:
						"Alchemy was asked to wake the server. Use get_server to see when it is active.",
					status: statusAfter(answer),
				},
				untrusted: [],
			};
		},
		title: "Wake the server",
	}),
	define({
		description: `CHANGES THE SERVER: runs one command in the game console, exactly as if an admin typed it. A command can do anything the game allows: kick or ban players, change settings, stop the game. One line of at most ${LIMITS.commandChars} characters. Only send a command the user asked for.`,
		destructive: true,
		input: {
			command: z
				.string()
				.min(1)
				.max(LIMITS.commandChars)
				.describe(
					'The command, on one line, without a leading "/". For example "say Restart in 5 minutes".'
				),
			serverId,
		},
		kind: "action",
		name: "send_console_command",
		async run(args, { api }) {
			const command = args.command.trim();
			if (command === "" || hasControlCharacters(command)) {
				throw new RefusedError(
					"A command must be one line of plain text: no line breaks and no control characters."
				);
			}
			await api.servers.command(args.serverId, command);
			return {
				data: {
					ok: true,
					result:
						"The command was sent. Use get_console to read what the game answered.",
				},
				untrusted: [],
			};
		},
		title: "Send a console command",
	}),
	define({
		description:
			"CHANGES THE SERVER: creates one new backup of the server's files with the given name. Nothing is deleted and nothing is restored.",
		input: {
			name: z
				.string()
				.min(1)
				.max(LIMITS.backupNameChars)
				.describe('A short name for the backup, for example "Before update".'),
			serverId,
		},
		kind: "action",
		name: "create_backup",
		async run(args, { api }) {
			const name = args.name.trim();
			if (name === "" || hasControlCharacters(name)) {
				throw new RefusedError("A backup name must be one line of plain text.");
			}
			const answer = await api.backups.create(args.serverId, { name });
			return {
				data: {
					ok: true,
					result:
						"The backup was started. Use list_backups to see when it is ready.",
					status: statusAfter(answer),
				},
				untrusted: [],
			};
		},
		title: "Create a backup",
	}),
	define({
		description: `CHANGES THE SERVER: creates one text file, or REPLACES the whole content of an existing one. The old content is lost unless there is a backup. At most ${LIMITS.fileWriteBytes / 1024} KB. Only write a file you read in full, and never one whose secret values were hidden.`,
		destructive: true,
		idempotent: true,
		input: {
			content: z.string().describe("The complete new content of the file."),
			path: filePath,
			serverId,
		},
		kind: "action",
		name: "write_file",
		async run(args, { api }) {
			const path = normalizePath(args.path, false);
			if (
				new TextEncoder().encode(args.content).length > LIMITS.fileWriteBytes
			) {
				throw new RefusedError(
					`The content is too large (the limit is ${LIMITS.fileWriteBytes / 1024} KB). Nothing was written.`
				);
			}
			if (args.content.includes(HIDDEN)) {
				throw new RefusedError(
					"The content holds hidden secret values from an earlier read, so writing it would destroy the real values. Nothing was written. Ask the user to edit this file in the Alchemy panel."
				);
			}
			await api.files.write(args.serverId, path, args.content);
			return {
				data: { ok: true, path, result: "The file was written." },
				untrusted: [],
			};
		},
		title: "Write a text file",
	}),
];
