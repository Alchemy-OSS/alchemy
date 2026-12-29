import { GameServer } from "@alchemy/db/models/game-server.model";
import type { GameServerAccountEvent } from "@alchemy/db/models/game-server-account-events";
import {
	NotificationChannel,
	type NotificationChannelFields,
} from "@alchemy/db/models/notification-channel.model";
import { NotificationOutbox } from "@alchemy/db/models/notification-outbox.model";
import {
	ACCOUNT_WEBHOOK_TEST_SERVER_ID,
	type AccountWebhookPayload,
} from "@alchemy/shared/account-webhook";
import type { Types } from "mongoose";

import { isDuplicateKeyError } from "../lib/mongo-errors";

/** Servers whose events one pass moves to the outbox. */
const MAX_SERVERS_PER_PASS = 100;
/** A create that fails right after the insert removes the record again; wait for it. */
export const CREATED_EVENT_SETTLE_MS = 10_000;

const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 6 * 60 * 60_000;

/** Retry delay of an account webhook delivery after `attempts` failed attempts. */
export function accountWebhookBackoffMs(attempts: number): number {
	return Math.min(
		BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1),
		BACKOFF_MAX_MS
	);
}

export type AccountWebhookChannel = NotificationChannelFields & {
	_id: Types.ObjectId;
};

/** The one webhook of an account; null when none is set. */
export function findAccountWebhook(
	userId: string
): Promise<AccountWebhookChannel | null> {
	return NotificationChannel.findOne({ accountId: userId })
		.lean<AccountWebhookChannel>()
		.exec();
}

/** The webhook body of a lifecycle event. */
function eventPayload(
	event: GameServerAccountEvent,
	server: { _id: Types.ObjectId; externalRef?: string | null }
): AccountWebhookPayload {
	return {
		event: event.event,
		id: event.id.toString(),
		occurredAt: event.at.toISOString(),
		server: {
			...(server.externalRef ? { externalRef: server.externalRef } : {}),
			id: server._id.toString(),
		},
		test: false,
		version: 1,
	};
}

/** The body of `POST /api/account/webhook/test`. */
export function accountWebhookTestPayload(
	now = new Date()
): AccountWebhookPayload {
	return {
		event: "server.created",
		id: `test-${now.getTime().toString(36)}`,
		occurredAt: now.toISOString(),
		server: { id: ACCOUNT_WEBHOOK_TEST_SERVER_ID },
		test: true,
		version: 1,
	};
}

/** Queue one event for the owner's webhook; the event id is the entry id. */
async function queueEvent(
	event: GameServerAccountEvent,
	server: { _id: Types.ObjectId; externalRef?: string | null },
	now: Date
): Promise<void> {
	const channel = await findAccountWebhook(event.userId);
	if (!channel) {
		return;
	}
	try {
		await NotificationOutbox.create({
			_id: event.id,
			channelId: channel._id,
			// In the order the events happened.
			nextAttemptAt: event.at < now ? event.at : now,
			payload: eventPayload(event, server),
			serverId: null,
		});
	} catch (error) {
		// Another process moved it, or this one stopped before the `$pull`.
		if (!isDuplicateKeyError(error)) {
			throw error;
		}
	}
}

/**
 * Move the lifecycle events waiting on server records to the notification
 * outbox (issue #107). An event leaves its server only after its outbox
 * entry exists, and the entry carries the event's id: a crash in between or
 * a second process repeats the step without a second delivery. Accounts
 * without a webhook drop their events. Returns the number of servers read.
 */
export async function queueAccountEvents(now: Date): Promise<number> {
	const servers = await GameServer.find({
		accountEvents: {
			$not: {
				$elemMatch: {
					at: { $gt: new Date(now.getTime() - CREATED_EVENT_SETTLE_MS) },
					event: "server.created",
				},
			},
		},
		"accountEvents.id": { $type: "objectId" },
	})
		.select({ accountEvents: 1, externalRef: 1 })
		.limit(MAX_SERVERS_PER_PASS)
		.lean()
		.exec();
	for (const server of servers) {
		const events = server.accountEvents ?? [];
		for (const event of events) {
			// One after the other: the outbox keeps the order.
			// biome-ignore lint/performance/noAwaitInLoops: ordered writes
			await queueEvent(event, server, now);
		}
		await GameServer.updateOne(
			{ _id: server._id },
			{
				$pull: { accountEvents: { id: { $in: events.map(({ id }) => id) } } },
			}
		).exec();
	}
	return servers.length;
}
