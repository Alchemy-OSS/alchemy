import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import { logActivity } from "../services/activity";
import { revokeLater } from "./revoke-outbox";

/**
 * #218: a larger plan is delivered at once and its prorated difference goes
 * on the subscription's next invoice (`PLAN_CHANGE_PRORATION`). While that
 * invoice is still to come, a deleted server's subscription ends at the end
 * of its period, which bills the difference, and not at once.
 */

const DAY_MS = 24 * 60 * 60_000;

/** The next invoice of a server without a (current) period end on record. */
const UNKNOWN_PERIOD_MS = 31 * DAY_MS;

/** The invoice is made at the period end and paid a little later. */
const INVOICE_SETTLES_MS = DAY_MS;

type Billed = Pick<
	GameServerDoc["billing"],
	"currentPeriodEnd" | "planDifference" | "subscriptionId"
>;

/** Fields to save with a plan change whose difference is invoiced later. */
export function planDifferenceFields(
	{ currentPeriodEnd, subscriptionId }: Billed,
	now = new Date()
): Record<string, unknown> {
	if (!subscriptionId) {
		return {};
	}
	const end = currentPeriodEnd?.getTime() ?? 0;
	const next = end > now.getTime() ? end : now.getTime() + UNKNOWN_PERIOD_MS;
	return {
		"billing.planDifference": {
			subscriptionId,
			until: new Date(next + INVOICE_SETTLES_MS),
		},
	};
}

/** A change to a larger plan made in the Polar portal: its difference waits too. */
export async function notePlanDifference(
	server: Pick<GameServerDoc, "_id" | "billing">
): Promise<void> {
	await GameServer.updateOne(
		{ _id: server._id },
		{ $set: planDifferenceFields(server.billing) }
	).exec();
}

/** Whether a difference still waits for the bound subscription's next invoice. */
export function planDifferenceWaits(
	billing: Partial<Billed> | null | undefined,
	now = new Date()
): boolean {
	const waiting = billing?.planDifference;
	if (!waiting || waiting.subscriptionId !== billing?.subscriptionId) {
		return false;
	}
	return new Date(waiting.until).getTime() > now.getTime();
}

/**
 * End the plan subscription of a deleted server: at once, or at the end of
 * its period while a difference waits. Never throws: the server is deleted
 * either way, and a failed call is tried again (#64) in the same way.
 */
export async function endPlanSubscription(
	polar: PolarClient,
	server: Pick<GameServerDoc, "_id" | "billing">
): Promise<void> {
	const { subscriptionId } = server.billing;
	if (!subscriptionId) {
		return;
	}
	const serverId = server._id.toString();
	const atPeriodEnd = planDifferenceWaits(server.billing);
	try {
		if (atPeriodEnd) {
			await polar.subscriptions.update({
				id: subscriptionId,
				subscriptionUpdate: { cancelAtPeriodEnd: true },
			});
		} else {
			await polar.subscriptions.revoke({ id: subscriptionId });
		}
		await logActivity({
			message: atPeriodEnd
				? "Subscription set to end at the end of the billing period, after the plan change is invoiced"
				: "Subscription canceled",
			metadata: { subscriptionId },
			serverId,
			type: atPeriodEnd ? "billing.canceled" : "billing.revoked",
		});
	} catch (error) {
		await revokeLater("subscription revoke failed", {
			atPeriodEnd,
			error,
			serverId,
			subscriptionId,
		});
	}
}
