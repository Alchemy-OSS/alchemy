import { toObjectId } from "@alchemy/db/ids";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { currentActor } from "../lib/actor-context";
import { serverBrand } from "../lib/brand";
import { createLogger, errorMessage } from "../lib/logger";
import { REDACTED, scrubValues, secretVariableValues } from "../lib/redact";
import { CONSOLE_COMMAND_TYPE, logActivity } from "./activity";

const log = createLogger("console-activity");

/** Commands one person sends in this time after the first share its entry. */
const SHARED_ENTRY_MS = 10 * 60_000;
/** The 50th command of an entry: once it is there, the next one starts a new entry. */
const LAST_COMMAND = "metadata.commands.49";
const MAX_COMMAND_CHARS = 500;

/** `rcon_password x`, `set api-token=x`: everything after the word is secret. */
const NAMED_SECRET =
	/((?:password|passwd|secret|token|api[_-]?key|private[_-]?key|setsteamaccount)[^\s=:]*[\s=:]+)\S.*$/is;
const SPACES = /\s+/g;
/** The sign-in commands of game server plugins. */
const SIGN_IN = /^(\/?(?:login|register)\s+)\S.*$/is;

/** A console command as Activity stores it: one short line without secrets. */
export function commandForActivity(
	command: string,
	secrets: readonly string[]
): string {
	const text = scrubValues(command.trim(), secrets)
		.replace(NAMED_SECRET, `$1${REDACTED}`)
		.replace(SIGN_IN, `$1${REDACTED}`)
		.replaceAll(SPACES, " ");
	return text.length > MAX_COMMAND_CHARS
		? `${text.slice(0, MAX_COMMAND_CHARS)}…`
		: text;
}

/** The stored message: without the commands, which not every member may read. */
function messageFor(count: number, via: "ai" | undefined): string {
	const what = count === 1 ? "a console command" : `${count} console commands`;
	return via === "ai" ? `${serverBrand().name} AI ran ${what}` : `Ran ${what}`;
}

export interface ConsoleCommandInput {
	command: string;
	server: GameServerDoc;
	serverId: string;
	userId: string;
	/** Set for the AI assistant. */
	via?: "ai";
}

/** Add the command to the person's recent entry; false when there is none. */
async function addToRecentEntry(
	{ serverId, userId, via }: ConsoleCommandInput,
	text: string
): Promise<boolean> {
	const actor = currentActor();
	const entry = await ActivityLog.findOneAndUpdate(
		{
			createdAt: { $gt: new Date(Date.now() - SHARED_ENTRY_MS) },
			// `null` also finds entries without the field.
			ip: actor?.ip ?? null,
			keyId: actor?.keyId ?? null,
			[LAST_COMMAND]: { $exists: false },
			"metadata.via": via ?? null,
			serverId: toObjectId(serverId),
			type: CONSOLE_COMMAND_TYPE,
			userId,
		},
		{ $push: { "metadata.commands": text } },
		{ returnDocument: "after", sort: { createdAt: -1 } }
	)
		.lean()
		.exec();
	if (!entry) {
		return false;
	}
	const { commands } = entry.metadata as { commands: string[] };
	// Only while this is the count: a command right after it says its own.
	await ActivityLog.updateOne(
		{ _id: entry._id, "metadata.commands": { $size: commands.length } },
		{ $set: { message: messageFor(commands.length, via) } }
	).exec();
	return true;
}

/**
 * Record a console command that reached the game (#287). Commands one
 * person sends shortly after each other share an entry, so that a pasted
 * list does not push everything else out of Activity. Never throws.
 */
export async function logConsoleCommand(
	input: ConsoleCommandInput
): Promise<void> {
	const { command, server, serverId, userId, via } = input;
	try {
		const text = commandForActivity(command, secretVariableValues(server));
		if (await addToRecentEntry(input, text)) {
			return;
		}
		await logActivity({
			message: messageFor(1, via),
			metadata: { commands: [text], ...(via ? { via } : {}) },
			serverId,
			type: CONSOLE_COMMAND_TYPE,
			userId,
		});
	} catch (error) {
		log.warn("failed to record a console command", {
			error: errorMessage(error),
			serverId,
		});
	}
}
