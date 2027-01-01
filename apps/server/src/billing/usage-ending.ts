import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { MIN_BILLED_RUNNING_MINUTES_PER_VM } from "@alchemy/shared/plans";
import type { Types } from "mongoose";

import { addonFields } from "./metered-addons";

/**
 * #241: accounts whose usage subscription is about to end, and what their
 * servers can still use until then (`./usage-minimum`).
 */

const MINUTE_MS = 60_000;

/**
 * #241: the minimum of an account that leaves is sent this long before its
 * subscription ends: time for a few retries, late enough that an owner who
 * comes back first is settled with the month as usual.
 */
export const SETTLE_BEFORE_END_MS = 3 * 60 * 60_000;
/**
 * #241: the same for an account that still has servers. Later, because what
 * they can still use until the end is taken off the shortfall.
 */
export const SETTLE_WITH_SERVERS_BEFORE_END_MS = 60 * 60_000;

export type LiveServer = GameServerFields & { _id: Types.ObjectId };

/** Whether the server's subscription is set to end at or before `until`. */
function endsBy({ billing }: LiveServer, until: number): boolean {
	return Boolean(
		billing.currentPeriodEnd &&
			billing.currentPeriodEnd.getTime() <= until &&
			billing.endingSubscriptionId === billing.subscriptionId
	);
}

/**
 * Whether the account goes on with this server: its subscription does not
 * end by `until`, or its checkout is open.
 */
function goesOn(server: LiveServer, until: number): boolean {
	return (
		server.status === "pending_payment" ||
		(Boolean(server.billing.subscriptionId) && !endsBy(server, until))
	);
}

export interface LeavingAccounts {
	/** When the last usage subscription of each account ends (ms), by user. */
	endsAt: Map<string, number>;
	/** The servers these accounts still have. */
	servers: LiveServer[];
}

/** The accounts whose monthly minimum has to be settled now. */
export async function leavingAccounts(now: Date): Promise<LeavingAccounts> {
	const until = now.getTime() + SETTLE_BEFORE_END_MS;
	const ending = await GameServer.find({
		$expr: {
			$eq: ["$billing.endingSubscriptionId", "$billing.subscriptionId"],
		},
		"billing.currentPeriodEnd": { $gt: now, $lte: new Date(until) },
		"billing.endingSubscriptionId": { $type: "string" },
		"billing.mode": "usage",
	})
		.select({ "billing.currentPeriodEnd": 1, userId: 1 })
		.lean<Pick<LiveServer, "billing" | "userId">[]>()
		.exec();
	const endsAt = new Map<string, number>();
	for (const { billing, userId } of ending) {
		const end = billing.currentPeriodEnd?.getTime() ?? 0;
		endsAt.set(userId, Math.max(endsAt.get(userId) ?? 0, end));
	}
	if (endsAt.size === 0) {
		return { endsAt, servers: [] };
	}
	const servers = await GameServer.find({
		adopted: null,
		"billing.mode": "usage",
		status: { $ne: "deleted" },
		userId: { $in: [...endsAt.keys()] },
	})
		.lean<LiveServer[]>()
		.exec();
	const lastCall = now.getTime() + SETTLE_WITH_SERVERS_BEFORE_END_MS;
	for (const server of servers) {
		const end = endsAt.get(server.userId) ?? 0;
		if (end > lastCall || goesOn(server, until)) {
			endsAt.delete(server.userId);
		}
	}
	return {
		endsAt,
		servers: servers.filter((server) => endsAt.has(server.userId)),
	};
}

/**
 * The most usage a server can still add between `start` and `until`, as one
 * usage bucket: awake all the time (an asleep one can be woken), plus the
 * started hour its VM is rounded up to, with its add-ons. High on purpose: a
 * shortfall that was sent cannot be taken back, so an account rather pays a
 * little less than the minimum than more than it owes. Null: nothing.
 */
export function serverRest(
	server: LiveServer,
	start: Date,
	until: number,
	now: Date
) {
	const metered = server.billing.meteredThrough ?? now;
	const open = until - Math.max(metered.getTime(), start.getTime());
	if (open <= 0) {
		return null;
	}
	const minutes =
		Math.ceil(open / MINUTE_MS) +
		(until > now.getTime() ? MIN_BILLED_RUNNING_MINUTES_PER_VM : 0);
	const awake = { ...server, status: "active" as const, wakeCapacity: null };
	const addons = addonFields("minutesField", ({ meter }) =>
		meter.billed(awake) ? minutes * (meter.units?.(awake) ?? 1) : 0
	) as Record<string, number>;
	return {
		...addons,
		minutesHibernated: 0,
		minutesRunning: minutes,
		planId: server.planId,
		userId: server.userId,
	};
}
