import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	TrialAccount,
	type TrialAccountFields,
} from "@alchemy/db/models/trial-account.model";
import type { ServerStatus } from "@alchemy/shared/api";
import { TRIAL_LOW_HOURS_THRESHOLD } from "@alchemy/shared/trial";

import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "./activity";
import { queueHibernate } from "./power";
import {
	FREE_MINUTES_TOTAL,
	MINUTE_MS,
	type TrialServiceDeps,
} from "./trial-shared";

const log = createLogger("trial");

/** Statuses in which a VM exists (charged against the free hours). */
const RUNNING: ReadonlySet<ServerStatus> = new Set([
	"provisioning",
	"installing",
	"active",
	"waking",
	"unreachable",
	"hibernating",
]);

/** A failed exhaustion hibernate is retried at most this often per server. */
export const EXHAUSTED_RETRY_MS = 15 * MINUTE_MS;

/**
 * Charge every running trial server's elapsed minutes to its owner (never
 * an adopted server's).
 */
export async function meterTrials(
	deps: TrialServiceDeps,
	exhaustedRetries: Map<string, number>,
	now: Date
): Promise<number> {
	const servers = await GameServer.find({
		adopted: null,
		"trial.active": true,
	})
		.select({
			"hetzner.serverId": 1,
			status: 1,
			trial: 1,
			userId: 1,
			wakeCapacity: 1,
		})
		.exec();
	let charged = 0;
	for (const server of servers) {
		try {
			await retryExhaustedHibernate(deps, exhaustedRetries, server, now);
			charged += await meterServer(deps, server, now);
		} catch (error) {
			log.warn("trial metering failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
			});
		}
	}
	return charged;
}

/**
 * A trial server whose exhaustion hibernate failed for good sits in
 * `error` with its VM still up, and is no longer metered (so
 * `afterCharge` never retries). Queue the hibernate again, at most every
 * EXHAUSTED_RETRY_MS per server and never behind a pending hibernate.
 */
async function retryExhaustedHibernate(
	deps: TrialServiceDeps,
	exhaustedRetries: Map<string, number>,
	server: Pick<GameServerDoc, "_id" | "hetzner" | "status" | "userId">,
	now: Date
): Promise<void> {
	const serverId = server._id.toString();
	if (server.status !== "error" || !server.hetzner?.serverId) {
		exhaustedRetries.delete(serverId);
		return;
	}
	const last = exhaustedRetries.get(serverId);
	if (last !== undefined && now.getTime() - last < EXHAUSTED_RETRY_MS) {
		return;
	}
	const account = await TrialAccount.findOne({ userId: server.userId })
		.select({ freeMinutesRemaining: 1 })
		.lean<Pick<TrialAccountFields, "freeMinutesRemaining">>()
		.exec();
	if ((account?.freeMinutesRemaining ?? FREE_MINUTES_TOTAL) > 0) {
		return;
	}
	if (await deps.queue.hasPendingJob(serverId, ["hibernate"])) {
		return;
	}
	exhaustedRetries.set(serverId, now.getTime());
	const fresh = await deps.store.findById(serverId);
	if (fresh?.status !== "error") {
		return;
	}
	await queueHibernate(deps, fresh, null, {
		message: "Hibernating: free trial hours used up",
		reason: "trial_exhausted",
	}).catch((error) =>
		log.warn("trial hibernate retry failed", {
			error: errorMessage(error),
			serverId,
		})
	);
}

async function meterServer(
	deps: TrialServiceDeps,
	server: GameServerDoc,
	now: Date
): Promise<number> {
	const { trial } = server;
	if (!trial) {
		return 0;
	}
	const previous = trial.meteredThrough ? new Date(trial.meteredThrough) : null;
	// v5 B3: a wake waiting for capacity has no VM and is not charged.
	if (!RUNNING.has(server.status) || server.wakeCapacity) {
		// Hibernated time is free: forget the anchor so it is not charged later.
		if (previous) {
			await GameServer.updateOne(
				{ _id: server._id, "trial.meteredThrough": previous },
				{ $set: { "trial.meteredThrough": null } }
			).exec();
		}
		return 0;
	}
	if (!previous) {
		await GameServer.updateOne(
			{ _id: server._id, "trial.meteredThrough": null },
			{
				$set: {
					"trial.deletionWarnedAt": null,
					"trial.lastActiveAt": now,
					"trial.meteredThrough": now,
				},
			}
		).exec();
		return 0;
	}
	const minutes = Math.floor((now.getTime() - previous.getTime()) / MINUTE_MS);
	if (minutes < 1) {
		return 0;
	}
	const through = new Date(previous.getTime() + minutes * MINUTE_MS);
	// Compare-and-set: only the instance that advances the anchor charges.
	const advanced = await GameServer.updateOne(
		{ _id: server._id, "trial.meteredThrough": previous },
		{
			$set: {
				"trial.deletionWarnedAt": null,
				"trial.lastActiveAt": now,
				"trial.meteredThrough": through,
			},
		}
	).exec();
	if (advanced.modifiedCount !== 1) {
		return 0;
	}
	const account = await TrialAccount.findOneAndUpdate(
		{ userId: server.userId },
		[
			{
				$set: {
					freeMinutesRemaining: {
						$max: [0, { $subtract: ["$freeMinutesRemaining", minutes] }],
					},
				},
			},
		],
		{ returnDocument: "after", updatePipeline: true }
	)
		.lean<TrialAccountFields>()
		.exec();
	const remaining = account?.freeMinutesRemaining ?? 0;
	await snapshot(deps, server.userId, remaining);
	await afterCharge(deps, server, account, remaining);
	return minutes;
}

/** Copy the balance onto the user's trial servers (shown in their DTOs). */
async function snapshot(
	deps: TrialServiceDeps,
	userId: string,
	remaining: number
): Promise<void> {
	const servers = await GameServer.find({ "trial.active": true, userId })
		.select({ _id: 1, trial: 1 })
		.lean()
		.exec();
	for (const server of servers) {
		if (server.trial?.freeMinutesRemaining !== remaining) {
			await deps.store.update(server._id.toString(), {
				$set: { "trial.freeMinutesRemaining": remaining },
			});
		}
	}
}

async function afterCharge(
	deps: TrialServiceDeps,
	server: GameServerDoc,
	account: TrialAccountFields | null,
	remaining: number
): Promise<void> {
	const serverId = server._id.toString();
	const lowMinutes = TRIAL_LOW_HOURS_THRESHOLD * 60;
	if (remaining <= 0) {
		const fresh = await deps.store.findById(serverId);
		if (fresh && fresh.desiredState === "running") {
			await queueHibernate(deps, fresh, null, {
				message: "Hibernating: free trial hours used up",
				reason: "trial_exhausted",
			}).catch((error) =>
				log.warn("trial hibernate failed", {
					error: errorMessage(error),
					serverId,
				})
			);
			await logActivity({
				message:
					"Your free trial hours are used up; the server hibernated. Upgrade the plan to keep playing.",
				metadata: { freeHoursRemaining: 0 },
				serverId,
				type: "trial.hours_low",
			});
		}
		return;
	}
	if (remaining <= lowMinutes && account && !account.lowHoursNotifiedAt) {
		const claimed = await TrialAccount.updateOne(
			{ lowHoursNotifiedAt: null, userId: server.userId },
			{ $set: { lowHoursNotifiedAt: new Date() } }
		).exec();
		if (claimed.modifiedCount === 1) {
			const hours = Math.floor((remaining / 60) * 10) / 10;
			await logActivity({
				message: `Only ${hours} free trial hours left`,
				metadata: { freeHoursRemaining: hours },
				serverId,
				type: "trial.hours_low",
			});
		}
	}
}
