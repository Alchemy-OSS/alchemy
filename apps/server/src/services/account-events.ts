import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type {
	GameServerAccountEvent,
	GameServerAccountEventFields,
} from "@alchemy/db/models/game-server-account-events";
import type { AccountWebhookEvent } from "@alchemy/shared/account-webhook";
import mongoose from "mongoose";

/**
 * Lifecycle events for the owner's account webhook (issue #107). Push one
 * with `$push: { accountEvents: accountEvent(...) }` in the same guarded
 * update that changes the state: a repeated payment webhook or job then
 * matches nothing and reports nothing. The notifier delivers them.
 */
export function accountEvent(
	event: AccountWebhookEvent,
	userId: string,
	at = new Date()
): GameServerAccountEvent {
	return { at, event, id: new mongoose.Types.ObjectId(), userId };
}

/** Fields of a server record at its create. */
export function newServerEventFields(
	userId: string
): Required<GameServerAccountEventFields> {
	return {
		accountEvents: [accountEvent("server.created", userId)],
		firstDeployPending: true,
	};
}

/** The server's agent connected: reports the deploy the first time only. */
export async function recordFirstDeploy(serverId: string): Promise<void> {
	const filter = { _id: toObjectId(serverId), firstDeployPending: true };
	const server = await GameServer.findOne(filter)
		.select({ userId: 1 })
		.lean()
		.exec();
	if (!server) {
		return;
	}
	await GameServer.updateOne(filter, {
		$push: { accountEvents: accountEvent("server.deployed", server.userId) },
		$set: { firstDeployPending: false },
	}).exec();
}
