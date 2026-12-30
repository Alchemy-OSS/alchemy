import type { PolarClient } from "@alchemy/auth/lib/payments";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "../services/activity";
import type { OpsEvent } from "../services/platform-watchdog";
import { endAtPeriodEnd, revokeSubscription } from "./transfer-settlement";

const log = createLogger("billing");

/** Attempts before a revoke is dead-lettered and alerted. */
export const MAX_REVOKE_ATTEMPTS = 8;
const FIRST_RETRY_MS = 5 * 60_000;
const MAX_RETRY_MS = 6 * 60 * 60_000;
const DRAIN_BATCH = 20;

const backoffMs = (attempts: number) =>
	Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1));

/**
 * #64: a revoke that failed is logged (as before) and queued, so a
 * subscription of a deleted server is never left billing. One row per
 * subscription: a repeat failure does not queue it twice.
 */
export async function revokeLater(
	what: string,
	input: {
		/** #218: end it at its period end, not at once. */
		atPeriodEnd?: boolean;
		error: unknown;
		serverId: string | null;
		subscriptionId: string;
	},
	now = new Date()
): Promise<void> {
	const { atPeriodEnd = false, serverId, subscriptionId } = input;
	const error = errorMessage(input.error);
	log.warn(what, { error, serverId, subscriptionId });
	await PendingRevoke.updateOne(
		{ _id: subscriptionId },
		{
			$set: { lastError: error },
			$setOnInsert: {
				atPeriodEnd,
				attempts: 0,
				createdAt: now,
				nextAttemptAt: new Date(now.getTime() + FIRST_RETRY_MS),
				reason: what,
				serverId,
				status: "pending",
			},
		},
		{ upsert: true }
	)
		.exec()
		.catch((queueError: unknown) =>
			log.error("could not queue a failed revoke", {
				error: errorMessage(queueError),
				subscriptionId,
			})
		);
}

export interface RevokeDrainDeps {
	alert: (event: OpsEvent) => Promise<void>;
	polar: Pick<PolarClient, "subscriptions"> | null;
}

/**
 * Retry due revokes (maintenance). Each row is claimed by a conditional
 * update (its next attempt moved on), so two API instances never retry
 * one row at once. A revoke Polar already ended counts as done. Returns
 * the subscriptions ended.
 */
export async function drainPendingRevokes(
	deps: RevokeDrainDeps,
	now = new Date()
): Promise<string[]> {
	const { polar } = deps;
	if (!polar) {
		return [];
	}
	const due = await PendingRevoke.find({
		nextAttemptAt: { $lte: now },
		status: "pending",
	})
		.sort({ nextAttemptAt: 1 })
		.limit(DRAIN_BATCH)
		.lean()
		.exec();
	const ended: string[] = [];
	for (const row of due) {
		const claimed = await PendingRevoke.findOneAndUpdate(
			{ _id: row._id, nextAttemptAt: row.nextAttemptAt, status: "pending" },
			{
				$inc: { attempts: 1 },
				$set: {
					nextAttemptAt: new Date(now.getTime() + backoffMs(row.attempts + 1)),
				},
			},
			{ returnDocument: "after" }
		)
			.lean()
			.exec();
		if (!claimed) {
			continue;
		}
		try {
			const end = claimed.atPeriodEnd ? endAtPeriodEnd : revokeSubscription;
			await end(polar as PolarClient, claimed._id);
			await PendingRevoke.deleteOne({ _id: claimed._id }).exec();
			ended.push(claimed._id);
			if (claimed.serverId) {
				await logActivity({
					message: "Subscription canceled (retried)",
					metadata: { subscriptionId: claimed._id },
					serverId: claimed.serverId,
					type: "billing.revoked",
				});
			}
		} catch (error) {
			await failedAgain(deps, claimed, errorMessage(error));
		}
	}
	return ended;
}

async function failedAgain(
	deps: RevokeDrainDeps,
	row: { _id: string; attempts: number; serverId: string | null },
	error: string
): Promise<void> {
	const dead = row.attempts >= MAX_REVOKE_ATTEMPTS;
	await PendingRevoke.updateOne(
		{ _id: row._id },
		{ $set: { lastError: error, ...(dead ? { status: "dead" } : {}) } }
	).exec();
	if (!dead) {
		return;
	}
	log.error("subscription revoke dead-lettered", {
		error,
		serverId: row.serverId,
		subscriptionId: row._id,
	});
	await deps
		.alert({
			key: `revoke_dead_letter:${row._id}`,
			message: `Polar refused to end subscription ${row._id} (server ${row.serverId ?? "unknown"}) ${row.attempts} times: ${error}. End it by hand in Polar so it stops billing.`,
			title: "Subscription revoke failed",
		})
		.catch((alertError: unknown) =>
			log.warn("dead letter alert failed", { error: errorMessage(alertError) })
		);
}
