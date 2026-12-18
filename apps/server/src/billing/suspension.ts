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
	/** Activity log writer (tests pass a stub); default `logActivity`. */
	logActivity?: typeof logActivity;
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

/** Attempts before a suspension that keeps losing a race gives up. */
const SUSPEND_ATTEMPTS = 3;

/** True when a lapse may (still) suspend this server. */
function suspendable(server: GameServerDoc): boolean {
	return !(
		NOT_SUSPENDABLE.has(server.status) ||
		server.suspendedAt ||
		isAdopted(server)
	);
}

/**
 * Suspend and hibernate one server whose billing lapsed.
 *
 * #89 (M5): the write is filtered on the status read before, so a status
 * change in between (the server woke or slept meanwhile) made it miss and
 * the lapse was dropped while the webhook still answered OK. Now a miss
 * re-reads the server and tries again; one that never lands throws, so the
 * webhook fails and Polar delivers the event again.
 */
export async function suspendServer(
	deps: SuspensionDeps,
	server: GameServerDoc,
	lapse: Lapse
): Promise<void> {
	const serverId = server._id.toString();
	let current: GameServerDoc | null = server;
	for (let attempt = 0; attempt < SUSPEND_ATTEMPTS; attempt += 1) {
		if (!(current && suspendable(current))) {
			return;
		}
		if (await suspendOnce(deps, current, lapse)) {
			return;
		}
		current = await deps.store.findById(serverId);
	}
	if (current && suspendable(current)) {
		throw new Error(
			`Billing suspension of ${serverId} kept losing a race; retry the event`
		);
	}
}

/** One guarded suspension write; false when the server changed meanwhile. */
async function suspendOnce(
	deps: SuspensionDeps,
	server: GameServerDoc,
	lapse: Lapse
): Promise<boolean> {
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
		return false;
	}
	if (!alreadyHibernated) {
		await deps.queue.cancelQueued(serverId, "Superseded by billing suspension");
		await deps.queue.enqueue(serverId, "hibernate");
	}
	await (deps.logActivity ?? logActivity)({
		message: `Server suspended: ${lapse.reason}`,
		metadata: {
			paymentFailed: lapse.paymentFailed,
			subscriptionId: lapse.subscriptionId,
		},
		serverId,
		type: "billing.suspended",
	});
	return true;
}
