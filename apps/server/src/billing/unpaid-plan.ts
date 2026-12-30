import type { PolarClient } from "@alchemy/auth/lib/payments";
import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import { planStorageOwed } from "@alchemy/shared/plan-storage";
import type { QueryFilter } from "mongoose";

import { FLEX_UNPAID_START_REASON, flexUnpaid } from "../flex/ledger";
import { outsideBilling } from "../lib/adopted";
import { conflict, paymentRequired } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { ServerStore } from "../services/server-store";
import { assertNotPartnerSold, PARTNER_PLAN_FIXED } from "./partner-checkout";
import { providerSilent } from "./provider-error";
import { type SuspensionDeps, suspendServer } from "./suspension";

/**
 * Servers that nobody pays for on a platform that bills (#35). A server is
 * created "free" while billing is off (`BILLING_MODE=disabled`); switching
 * billing on later does not change its record, so it would keep its plan
 * without a payment for good. Everything that decides about such a server
 * is here: what counts as unpaid, the start gate and the sweep that stops
 * them until their plan is paid.
 *
 * Never unpaid: complimentary and adopted servers (an operator's, outside
 * billing by design), free trials (their own limits) and extra servers of
 * a main server that pays for them.
 */

const log = createLogger("billing.unpaid-plan");

type BilledServer = Pick<
	GameServerDoc,
	"adopted" | "billing" | "complimentary" | "extraServerOf" | "trial"
>;

/** Statuses of a server that is gone or on its way out. */
const GONE = ["deleted", "deleting"] as const;

/** `statusMessage` (after "Suspended: ") of a server stopped by the sweep. */
export const UNPAID_PLAN_REASON =
	"nobody pays for this server yet. Complete the payment to start it again. Your files are kept";

/** `error` of a start job of a server that has to be paid first. */
export const UNPAID_START_REASON =
	"Not started: the plan of this server is not paid";

/** `error` of a start job of a server whose extra storage is not paid. */
export const PLAN_STORAGE_START_REASON =
	"Not started: the extra storage of this server is not paid";

/**
 * Whether the record says nobody pays for the server: its own mode is
 * "free", or it is billed by the hour on a platform that only sells
 * subscriptions (nothing meters it there). An extra server is judged by
 * its main server ({@link extraServerIsPaid}), not here.
 */
export function runsWithoutPaying(
	server: BilledServer,
	platformMode: BillingMode
): boolean {
	if (
		platformMode === "disabled" ||
		outsideBilling(server) ||
		server.trial?.active ||
		server.extraServerOf ||
		// #117: a Flex server pays each hour from credit before it runs.
		server.billing?.flex
	) {
		return false;
	}
	const mode = server.billing?.mode ?? "free";
	return (
		mode === "free" || (mode === "usage" && platformMode === "subscription")
	);
}

/**
 * Whether billing lets the server run right now (every wake, start and join
 * asks): never while suspended or waiting for its first payment, never
 * without a payer; a subscription server needs a paid period that has not
 * ended, and extra storage on its disk that is paid (#82).
 */
export function billingAllowsRun(
	platformMode: BillingMode,
	server: Pick<GameServerDoc, "billing" | "status" | "suspendedAt"> &
		Partial<BilledServer & Pick<GameServerDoc, "planStorage">>,
	now: Date
): boolean {
	if (
		server.suspendedAt ||
		server.status === "suspended" ||
		server.status === "pending_payment" ||
		runsWithoutPaying(server as BilledServer, platformMode)
	) {
		return false;
	}
	if (
		platformMode !== "subscription" ||
		server.billing?.mode !== "subscription" ||
		outsideBilling(server)
	) {
		return true;
	}
	if (planStorageOwed(server.planStorage)) {
		return false;
	}
	const { currentPeriodEnd, subscriptionId } = server.billing;
	return Boolean(
		subscriptionId &&
			currentPeriodEnd &&
			new Date(currentPeriodEnd).getTime() > now.getTime()
	);
}

/**
 * The last gate of every start, whatever queued it: why the worker must not
 * run a start job of this server, or null. The one start of a suspended
 * server that is allowed is the wake for its final backup.
 */
export function startRefusal(
	server: GameServerDoc | null,
	platformMode: BillingMode
): string | null {
	if (!server || platformMode === "disabled" || outsideBilling(server)) {
		return null;
	}
	if (flexUnpaid(server)) {
		return FLEX_UNPAID_START_REASON;
	}
	const unpaid =
		server.status === "pending_payment" ||
		(Boolean(server.suspendedAt) && !server.billing?.unpaidFinalBackup) ||
		runsWithoutPaying(server, platformMode);
	if (unpaid) {
		return UNPAID_START_REASON;
	}
	return planStorageOwed(server.planStorage) &&
		!server.billing?.unpaidFinalBackup
		? PLAN_STORAGE_START_REASON
		: null;
}

/**
 * Refuses a plan change nobody would pay for: the server has no paid plan
 * (402), or it is an extra server, whose plan is its main server's (409).
 */
export function assertPlanChangePaid(
	server: BilledServer & Partial<Pick<GameServerDoc, "partner">>,
	platformMode: BillingMode
): void {
	assertNotPartnerSold(server, PARTNER_PLAN_FIXED);
	// #117: a Flex server's hourly price follows its size, so it keeps it.
	if (server.billing?.flex) {
		throw conflict("A Flex server keeps its size", "plan_flex_fixed");
	}
	if (platformMode === "disabled" || outsideBilling(server)) {
		return;
	}
	if (server.extraServerOf) {
		throw conflict(
			"An extra server has the plan of its main server",
			"plan_addon_extra_server"
		);
	}
	if (runsWithoutPaying(server, platformMode)) {
		throw paymentRequired("Pay for this server first, then change its plan");
	}
}

/**
 * Whether the owner can open a checkout for the server's plan: it waits for
 * its first payment, or it is suspended on the platform's own billing (an
 * extra server follows its main server's payment).
 */
export function awaitsPlanPayment(
	server: BilledServer & Pick<GameServerDoc, "status" | "suspendedAt">,
	platformMode: BillingMode
): boolean {
	if (outsideBilling(server)) {
		return false;
	}
	if (server.status === "pending_payment") {
		return true;
	}
	return (
		Boolean(server.suspendedAt) &&
		server.billing?.mode === platformMode &&
		!(server.extraServerOf || server.trial?.active)
	);
}

/** Polar statuses of a subscription that can never be paid again. */
const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

/**
 * Before a new checkout of a suspended server: lets go of a plan
 * subscription that has ended, so the new one can bind to the server. One
 * that is still open (a failed payment Polar retries) is paid there, never
 * with a second subscription (409). One that is paid after all needs no
 * checkout: `recover` lifts the suspension (`recoverPaidServer`, #208).
 */
export async function releaseEndedPlan(
	polar: PolarClient,
	server: GameServerDoc,
	recover: () => Promise<boolean>
): Promise<void> {
	const subscriptionId = server.billing?.subscriptionId;
	if (!(server.suspendedAt && subscriptionId)) {
		return;
	}
	const live = await polar.subscriptions
		.get({ id: subscriptionId })
		.catch((error: unknown) => {
			log.error("subscription lookup failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
				subscriptionId,
			});
			throw providerSilent();
		});
	if (!ENDED_STATUSES.has(live.status)) {
		if (await recover()) {
			throw conflict(
				"This server is paid already. It starts again now, no second payment is needed",
				"payment_processing"
			);
		}
		throw conflict(
			"The last payment of this server failed. Update your payment method under Account, Manage billing, and the server starts again once it is paid",
			"payment_failed"
		);
	}
	const ended = {
		"billing.checkoutId": null,
		"billing.currentPeriodEnd": null,
		"billing.subscriptionId": null,
	};
	await GameServer.updateOne(
		{ _id: server._id, "billing.subscriptionId": subscriptionId },
		{ $set: ended }
	).exec();
	server.set(ended);
}

/** Whether an extra server's main server pays for it. */
export function extraServerIsPaid(
	extra: Pick<GameServerDoc, "suspendedAt">,
	main: GameServerDoc | null,
	platformMode: BillingMode
): boolean {
	if (!main || runsWithoutPaying(main, platformMode)) {
		return false;
	}
	if (outsideBilling(main) || platformMode !== "subscription") {
		return true;
	}
	// Suspended: its subscription ended and paying again lifts it.
	const addons = main.planAddons;
	return Boolean(
		(addons?.serversSubscriptionId && addons.extraServers > 0) ||
			extra.suspendedAt
	);
}

export interface UnpaidPlanDeps extends SuspensionDeps {
	billing: { readonly mode: BillingMode };
	store: ServerStore;
}

/**
 * Stops every server nobody pays for, on a platform that bills (at boot,
 * before any job runs, and with the maintenance chores). The server gets
 * the platform's billing mode and is suspended until the owner completes
 * the payment of its plan. Its files are kept and, unlike after a failed
 * payment, no deletion date is set: the owner never agreed to pay for it.
 * Returns how many servers it stopped.
 */
export async function stopUnpaidServers(deps: UnpaidPlanDeps): Promise<number> {
	const { mode } = deps.billing;
	if (mode === "disabled") {
		return 0;
	}
	const unpaid: Record<string, unknown> = {
		$or: [
			{
				"billing.mode": {
					$in:
						mode === "subscription" ? [null, "free", "usage"] : [null, "free"],
				},
			},
			// Stopped halfway by a crash: switched over, but not suspended yet.
			...(mode === "subscription"
				? [
						{
							"billing.mode": mode,
							"billing.subscriptionId": null,
							status: { $ne: "pending_payment" },
							suspendedAt: null,
						},
					]
				: []),
		],
		adopted: null,
		complimentary: null,
		desiredState: { $ne: "deleted" },
		status: { $nin: [...GONE] },
		"trial.active": { $ne: true },
	};
	const candidates = await GameServer.find(
		unpaid as QueryFilter<GameServerFields>
	).exec();
	// Extra servers first: they are judged by their main server's record,
	// which the second pass changes.
	const extras = candidates.filter((server) => server.extraServerOf);
	const mains = candidates.filter((server) => !server.extraServerOf);
	let stopped = 0;
	for (const server of [...extras, ...mains]) {
		try {
			if (await stopUnpaidServer(deps, server)) {
				stopped += 1;
			}
		} catch (error) {
			log.error("stopping an unpaid server failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
			});
		}
	}
	if (stopped > 0) {
		log.warn("servers without a paid plan stopped", { stopped });
	}
	return stopped;
}

async function stopUnpaidServer(
	deps: UnpaidPlanDeps,
	server: GameServerDoc
): Promise<boolean> {
	const { mode } = deps.billing;
	if (server.extraServerOf) {
		const main = await deps.store.findById(server.extraServerOf.toString());
		if (extraServerIsPaid(server, main, mode)) {
			return false;
		}
	}
	const previous = server.billing?.mode ?? null;
	const subscriptionId = server.billing?.subscriptionId ?? null;
	const switched = await deps.store.update(
		server._id.toString(),
		{
			$set: {
				"billing.checkoutId": null,
				"billing.currentPeriodEnd": null,
				"billing.mode": mode,
				"billing.subscriptionId": null,
				...unpaidAddons(server, mode),
			},
			...(server.extraServerOf ? { $unset: { extraServerOf: 1 } } : {}),
		},
		{
			"billing.mode": previous,
			"billing.subscriptionId": subscriptionId,
		} as Parameters<ServerStore["update"]>[2]
	);
	if (!switched) {
		// Paid or changed since it was read: the next sweep looks again.
		return false;
	}
	await suspendServer(deps, switched, {
		deletes: false,
		paymentFailed: false,
		reason: UNPAID_PLAN_REASON,
		subscriptionId,
	});
	return true;
}

/** Extra memory and extra servers given out while nothing was billed. */
function unpaidAddons(
	server: GameServerDoc,
	mode: BillingMode
): Record<string, number> {
	const addons = server.planAddons;
	if (!addons) {
		return {};
	}
	return {
		...(addons.serversSubscriptionId ? {} : { "planAddons.extraServers": 0 }),
		// By the hour, extra memory is metered with the server once it is paid.
		...(addons.memorySubscriptionId || mode === "usage"
			? {}
			: { "planAddons.extraMemoryGb": 0 }),
	};
}
