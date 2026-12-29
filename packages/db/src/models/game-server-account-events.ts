import type { AccountWebhookEvent } from "@alchemy/shared/account-webhook";
import mongoose, { type Schema as MongooseSchema, type Types } from "mongoose";

const { Schema } = mongoose;

/**
 * Issue #107: a lifecycle event for the owner's account webhook. It is
 * written in the same update as the change it reports, so neither can
 * exist without the other, and the notifier moves it to the notification
 * outbox.
 */
export interface GameServerAccountEvent {
	at: Date;
	event: AccountWebhookEvent;
	/** The delivery id (also the id of the outbox entry). */
	id: Types.ObjectId;
	/** The owner when it happened: whose webhook hears it. */
	userId: string;
}

export interface GameServerAccountEventFields {
	/** Events not moved to the outbox yet; absent or empty when none wait. */
	accountEvents?: GameServerAccountEvent[];
	/**
	 * True from the create until the server's first agent connects. Absent
	 * on servers older than account webhooks: they never report a deploy.
	 */
	firstDeployPending?: boolean;
}

/** Schema paths of {@link GameServerAccountEventFields}. */
export const gameServerAccountEventPaths = {
	accountEvents: { default: undefined, type: [Schema.Types.Mixed] },
	firstDeployPending: { type: Boolean },
};

/** The notifier's search for waiting events. */
export function addAccountEventsIndex<T>(schema: MongooseSchema<T>): void {
	schema.index(
		{ "accountEvents.id": 1 },
		{
			name: "account_events",
			partialFilterExpression: { "accountEvents.id": { $type: "objectId" } },
		}
	);
}
