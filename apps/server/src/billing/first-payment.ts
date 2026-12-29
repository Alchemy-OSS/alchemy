import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerHost } from "@alchemy/db/models/game-server-host";

import type { JobQueue } from "../provisioner/queue";
import { accountEvent } from "../services/account-events";
import { logActivity } from "../services/activity";
import type { ServerStore } from "../services/server-store";
import type { PaymentEvent } from "./payment-binding";

/** What a server's first cleared payment changes. */
export interface FirstPaymentDeps {
	/** Activity log writer (tests pass a stub); default `logActivity`. */
	logActivity?: typeof logActivity;
	/**
	 * Issue #115: the paid host of a server whose payment cleared (Hetzner
	 * Cloud in the EU; null: the platform's own cloud). Absent: no paid
	 * hosts on this API. Read only, it never creates anything.
	 */
	placeHost?: (server: GameServerDoc) => Promise<GameServerHost | null>;
	queue: JobQueue;
	store: ServerStore;
}

/**
 * First payment: pending_payment -> queued (atomic, so duplicate webhooks
 * deploy once) with the server's paid host, then its one deploy job. This
 * is the only place a paid server's machine is ordered from: nothing is
 * created before the payment cleared. False: the server was not waiting
 * for its first payment.
 */
export async function queueFirstDeploy(
	deps: FirstPaymentDeps,
	server: GameServerDoc,
	input: PaymentEvent
): Promise<boolean> {
	const serverId = server._id.toString();
	if (server.status !== "pending_payment") {
		return false;
	}
	const host = (await deps.placeHost?.(server)) ?? null;
	const queued = await deps.store.update(
		serverId,
		{
			$push: { accountEvents: accountEvent("billing.paid", server.userId) },
			$set: {
				desiredState: "running",
				host,
				status: "queued",
				statusMessage: "Payment received, queued for provisioning",
			},
		},
		{ status: "pending_payment" }
	);
	if (!queued) {
		return false;
	}
	await deps.queue.enqueue(serverId, "deploy");
	await (deps.logActivity ?? logActivity)({
		message: "Payment received; server queued",
		metadata: { ...input },
		serverId,
		type: "billing.paid",
	});
	return true;
}
