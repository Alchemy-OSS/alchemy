import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import type { JobQueue } from "../provisioner/queue";
import { logActivity } from "../services/activity";
import type { ServerStore } from "../services/server-store";
import { UNPAID_CLOCK_CLEARED, unpaidClockStart } from "./unpaid-grace";
import { liveBoundServers } from "./usage-account";

/**
 * Suspending a server whose billing lapsed and lifting the suspension once
 * it is paid again (`BillingService.suspend` and `markPaid`). A suspension
 * starts the unpaid grace clock (money review #2) and a payment stops it.
 * An adopted server is outside billing: never suspended, nothing lifted.
 */

/** What suspending and lifting change. */
export interface SuspensionDeps {
	queue: JobQueue;
	store: ServerStore;
}

/** Why a server is suspended (`BillingService.suspend`). */
export interface Lapse {
	/**
	 * False: the server is kept until its owner decides, no deletion date is
	 * set (`stopUnpaidServers`). Default: deleted after the grace period.
	 */
	deletes?: boolean;
	/** A failed payment (past due / unpaid), notified as such (v3 F1). */
	paymentFailed: boolean;
	reason: string;
	subscriptionId: string | null;
}

/** Statuses a lapse never suspends (gone, already suspended, never paid). */
const NOT_SUSPENDABLE = new Set([
	"deleted",
	"deleting",
	"suspended",
	"pending_payment",
]);

/**
 * The servers a subscription event acts on: in usage billing every live
 * server bound to the account's subscription (money review #4), else the
 * server alone.
 */
export async function serversSharing(
	server: GameServerDoc,
	subscriptionId: string | null | undefined
): Promise<GameServerDoc[]> {
	if (server.billing?.mode !== "usage" || !subscriptionId) {
		return [server];
	}
	const bound = await liveBoundServers(subscriptionId);
	return bound.length > 0 ? bound : [server];
}

/** A payment unlocks a suspended server and stops its unpaid clock. */
export async function liftSuspension(
	deps: SuspensionDeps,
	server: GameServerDoc
): Promise<void> {
	if (isAdopted(server)) {
		return;
	}
	const serverId = server._id.toString();
	const lifted = await deps.store.update(
		serverId,
		{
			$set: {
				desiredState: "running",
				statusMessage: "Payment received, waking up",
				suspendedAt: null,
				...(server.status === "suspended" ? { status: "hibernated" } : {}),
				...UNPAID_CLOCK_CLEARED,
			},
		},
		{ suspendedAt: { $ne: null } }
	);
	if (lifted) {
		await deps.queue.enqueue(serverId, "wake");
		await logActivity({
			message: "Payment received; suspension lifted",
			serverId,
			type: "billing.reactivated",
		});
	}
}

/** Suspend and hibernate one server whose billing lapsed. */
export async function suspendServer(
	deps: SuspensionDeps,
	server: GameServerDoc,
	lapse: Lapse
): Promise<void> {
	if (
		NOT_SUSPENDABLE.has(server.status) ||
		server.suspendedAt ||
		isAdopted(server)
	) {
		return;
	}
	const serverId = server._id.toString();
	const alreadyHibernated = server.status === "hibernated";
	const now = new Date();
	// #64: only the first of parallel lapse events suspends (and queues).
	const suspended = await deps.store.update(
		serverId,
		{
			$set: {
				desiredState: "hibernated",
				statusMessage: `Suspended: ${lapse.reason}`,
				suspendedAt: now,
				...(alreadyHibernated ? { status: "suspended" } : {}),
				// Money review #2: deleted after the grace period unless paid.
				...(lapse.deletes === false ? {} : unpaidClockStart(now)),
			},
		},
		{ status: server.status, suspendedAt: null }
	);
	if (!suspended) {
		return;
	}
	if (!alreadyHibernated) {
		await deps.queue.cancelQueued(serverId, "Superseded by billing suspension");
		await deps.queue.enqueue(serverId, "hibernate");
	}
	await logActivity({
		message: `Server suspended: ${lapse.reason}`,
		metadata: {
			paymentFailed: lapse.paymentFailed,
			subscriptionId: lapse.subscriptionId,
		},
		serverId,
		type: "billing.suspended",
	});
}
