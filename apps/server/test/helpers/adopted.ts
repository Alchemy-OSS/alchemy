import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import { createGameServer } from "./app";

/** The record of a machine an operator adopted (#55). */
const ADOPTION = {
	at: new Date("2026-12-18T04:00:00.000Z"),
	by: "ops@example.test",
	fileOwner: "1001:1001",
	unit: "tf2.service",
};

/** An adopted server with the given fields. */
export const createAdoptedServer = (
	userId: string,
	fields: Record<string, unknown> = {}
) => createGameServer(userId, { ...fields, adopted: ADOPTION });

/**
 * Two servers of one owner that differ only in who made the machine, so a
 * job that handles the ordinary one skips the other because it is adopted.
 */
export async function adoptedAndOrdinary(
	userId: string,
	fields: Record<string, unknown> = {}
): Promise<{ adopted: GameServerDoc; ordinary: GameServerDoc }> {
	return {
		adopted: await createAdoptedServer(userId, fields),
		ordinary: await createGameServer(userId, fields),
	};
}

export const idOf = (server: GameServerDoc) => server._id.toString();

/** The stored record as a plain object. */
export async function storedServer(server: GameServerDoc) {
	const stored = await GameServer.findById(server._id).lean().exec();
	if (!stored) {
		throw new Error(`Server ${idOf(server)} is gone`);
	}
	return stored;
}
