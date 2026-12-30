import {
	GameServer,
	type GameServerDoc,
	GONE_SERVER_STATUSES,
} from "@alchemy/db/models/game-server.model";

import { logActivity } from "../services/activity";
import type { OpsEvent } from "../services/platform-watchdog";
import { recheckOpenInvoices } from "./account-unpaid";
import { isNotFound } from "./polar-own-customer";
import { UNPAID_CLOCK_CLEARED, unpaidClockStart } from "./unpaid-grace";
import type { RecheckBilling } from "./unpaid-recheck";

/**
 * #210: a server is never deleted for being unpaid while its owner's
 * payment is refused. An open invoice blocks every new checkout of the
 * account; when it can no longer be paid at Polar either, only an operator
 * can lift the block. Until then the server is held: no deletion date and no
 * warnings, and the operators are told once. Its grace period starts again
 * once the account may pay.
 */

/** Statuses of a subscription whose open invoice is paid in the portal. */
const PAYABLE_STATUSES: ReadonlySet<string> = new Set(["past_due", "unpaid"]);

export interface UnpaidHoldDeps {
	alert: (event: OpsEvent) => Promise<void>;
	billing: Pick<RecheckBilling, "polar" | "unpaid">;
}

/** Whether the owner can pay for the server's own subscription at Polar. */
async function payableAtPolar(
	polar: NonNullable<RecheckBilling["polar"]>,
	subscriptionId: string | null | undefined
): Promise<boolean> {
	if (!subscriptionId) {
		return false;
	}
	try {
		const live = await polar.subscriptions.get({ id: subscriptionId });
		return PAYABLE_STATUSES.has(live.status);
	} catch (error) {
		if (isNotFound(error)) {
			return false;
		}
		throw error;
	}
}

/** Takes the deletion date away, once per hold. */
async function hold(
	deps: UnpaidHoldDeps,
	server: Pick<GameServerDoc, "_id">,
	now: Date
): Promise<void> {
	const held = await GameServer.updateOne(
		{
			_id: server._id,
			"billing.unpaidFinalBackup": null,
			"billing.unpaidKept": { $ne: true },
			suspendedAt: { $ne: null },
		},
		{
			$set: {
				...UNPAID_CLOCK_CLEARED,
				"billing.unpaidHeldAt": now,
				"billing.unpaidKept": true,
			},
		}
	).exec();
	if (held.modifiedCount !== 1) {
		return;
	}
	const serverId = server._id.toString();
	await logActivity({
		message:
			"This server is not deleted for now: an open invoice of the account can no longer be paid. Contact support to settle it",
		serverId,
		type: "billing.deletion_canceled",
	});
	await deps.alert({
		key: `unpaid_hold:${serverId}`,
		message: `Server ${serverId} is unpaid, but its owner cannot pay: an open invoice of the account blocks every checkout and can no longer be paid at Polar. The server is kept until the invoice is cleared on the account's admin page.`,
		title: "Unpaid server on hold",
	});
}

/**
 * Whether the owner's payment for an unpaid server would be refused right
 * now; the caller then leaves the server alone. Polar is asked first. A
 * failed lookup throws, so nothing happens until Polar answers.
 */
export async function holdRefusedServer(
	deps: UnpaidHoldDeps,
	serverId: string,
	now: Date
): Promise<boolean> {
	const { polar, unpaid } = deps.billing;
	const server = polar ? await GameServer.findById(serverId).exec() : null;
	if (!(polar && server)) {
		return false;
	}
	const userId = server.userId.toString();
	if (!(await unpaid.invoices.hasOpen(userId))) {
		return false;
	}
	await recheckOpenInvoices(unpaid, userId);
	if (!(await unpaid.invoices.hasOpen(userId))) {
		// Blocked up to now by an invoice that is paid: the full time again.
		await GameServer.updateOne(
			{ _id: server._id, suspendedAt: { $ne: null } },
			{ $set: unpaidClockStart(now) }
		).exec();
		return true;
	}
	if (await payableAtPolar(polar, server.billing?.subscriptionId)) {
		return false;
	}
	await hold(deps, server, now);
	return true;
}

/** Starts the grace period of held servers whose account may pay again. */
export async function releaseHeldServers(
	{ unpaid }: Pick<RecheckBilling, "unpaid">,
	now: Date
): Promise<number> {
	const held = await GameServer.find({
		"billing.unpaidHeldAt": { $type: "date" },
		status: { $nin: GONE_SERVER_STATUSES },
		suspendedAt: { $ne: null },
	})
		.select({ userId: 1 })
		.lean()
		.exec();
	let released = 0;
	for (const server of held) {
		if (await unpaid.invoices.hasOpen(server.userId.toString())) {
			continue;
		}
		const started = await GameServer.updateOne(
			{
				_id: server._id,
				"billing.unpaidHeldAt": { $type: "date" },
				suspendedAt: { $ne: null },
			},
			{ $set: unpaidClockStart(now) }
		).exec();
		released += started.modifiedCount;
	}
	return released;
}
