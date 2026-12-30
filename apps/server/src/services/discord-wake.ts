import { DiscordWake } from "@alchemy/db/models/discord-wake.model";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { WakeLinkTokenSchema } from "@alchemy/shared/wake-link";

import { ApiHttpError } from "../lib/errors";
import { serverOfWakeLink } from "./wake-links";

/**
 * Which game servers a Discord server may wake (#49). Connecting one takes
 * its wake link, so it is the owner's choice, and turning the link off or
 * making a new one ends it.
 */

/** Game servers per Discord server. */
export const DISCORD_WAKE_MAX = 10;

const LINK_PATH = /\/w\/([^/?#]+)\/?(?:[?#].*)?$/;

export interface ConnectedServer {
	server: GameServerDoc;
	token: string;
}

async function serverOrNull(token: string): Promise<GameServerDoc | null> {
	try {
		return await serverOfWakeLink(token);
	} catch (error) {
		if (error instanceof ApiHttpError && error.status === 404) {
			return null;
		}
		throw error;
	}
}

/** The token in a pasted wake link (or the bare token). */
export function tokenOfLink(link: string): string | null {
	const text = link.trim();
	const parsed = WakeLinkTokenSchema.safeParse(
		LINK_PATH.exec(text)?.[1] ?? text
	);
	return parsed.success ? parsed.data : null;
}

/** The connected servers whose link still works; the others are dropped. */
export async function connectedServers(
	guildId: string
): Promise<ConnectedServer[]> {
	const rows = await DiscordWake.find({ guildId })
		.sort({ createdAt: 1 })
		.lean()
		.exec();
	const found = await Promise.all(
		rows.map(async ({ _id, token }) => ({
			_id,
			server: await serverOrNull(token),
			token,
		}))
	);
	const dead = found.filter((row) => !row.server).map((row) => row._id);
	if (dead.length > 0) {
		await DiscordWake.deleteMany({ _id: { $in: dead } }).exec();
	}
	return found.flatMap(({ server, token }) =>
		server ? [{ server, token }] : []
	);
}

export async function connectServer(
	guildId: string,
	link: string
): Promise<GameServerDoc | "bad_link" | "full"> {
	const token = tokenOfLink(link);
	const server = token ? await serverOrNull(token) : null;
	if (!(token && server)) {
		return "bad_link";
	}
	const connected = await connectedServers(guildId);
	if (
		connected.length >= DISCORD_WAKE_MAX &&
		!connected.some((c) => c.server._id.equals(server._id))
	) {
		return "full";
	}
	await DiscordWake.updateOne(
		{ guildId, serverId: server._id },
		{ $set: { token }, $setOnInsert: { createdAt: new Date() } },
		{ upsert: true }
	).exec();
	return server;
}

export async function disconnectServer(
	guildId: string,
	server: GameServerDoc
): Promise<void> {
	await DiscordWake.deleteOne({ guildId, serverId: server._id }).exec();
}

/**
 * The server a member means: the only one, or the one with that name (the
 * start of the name is enough when it fits one server).
 */
export function pickServer(
	connected: readonly ConnectedServer[],
	name: string | null
): ConnectedServer | null {
	if (!name) {
		return connected.length === 1 ? (connected[0] ?? null) : null;
	}
	const wanted = name.toLowerCase();
	const names = connected.map((c) => c.server.name.toLowerCase());
	const exact = names.indexOf(wanted);
	if (exact !== -1) {
		return connected[exact] ?? null;
	}
	const starts = connected.filter((_, i) => names[i]?.startsWith(wanted));
	return starts.length === 1 ? (starts[0] ?? null) : null;
}
