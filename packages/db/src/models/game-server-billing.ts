/** Billing state of a game server (`GameServer.billing`) and its journals. */

export const BILLING_MODES = ["subscription", "usage", "free"] as const;
export type ServerBillingMode = (typeof BILLING_MODES)[number];

/** A metered interval not yet confirmed in the usage buckets (v3 H11). */
export interface PendingUsageMeter {
	/**
	 * Ids of the add-ons (`@alchemy/shared/addons`) billed for these
	 * minutes, each metered in parallel under its own meter state. Absent
	 * on advances journaled before the add-on catalog (read `staticIp`).
	 */
	addons?: string[];
	from: Date;
	/** `${serverId}:${to}`; recorded on each bucket it was applied to. */
	id: string;
	minutes: number;
	planId: string | null;
	state: "running" | "hibernated";
	/**
	 * v5 B2: the Static IP add-on was on for these minutes (metered as
	 * `static_ip` in parallel). Absent on advances journaled before v5.
	 */
	staticIp?: boolean;
	userId: string;
}

/**
 * v5 H3: a VM lifetime that ended (hibernate, destroy) whose round-up to
 * whole billed hours (`billedRunningMinutes`) the usage meter has not
 * applied yet. `id` is `${serverId}:vm:${createdAt}`.
 */
export interface VmRoundUp {
	createdAt: Date;
	endedAt: Date;
	id: string;
	planId: string;
	userId: string;
}

export interface GameServerBilling {
	checkoutId: string | null;
	currentPeriodEnd: Date | null;
	/**
	 * Usage billing (v3 H11): minutes up to here have been metered into
	 * usage buckets. Advanced atomically (compare-and-set) by the meter, so
	 * concurrent meters never bill a minute twice; null while not billed.
	 */
	meteredThrough: Date | null;
	mode: ServerBillingMode;
	/**
	 * Usage billing (v3 H11): the minutes of the latest `meteredThrough`
	 * advance, written in the same compare-and-set and cleared once they are
	 * in the usage buckets. A meter that dies in between leaves it set; the
	 * next tick replays it (idempotently), so minutes are never lost.
	 */
	pendingMeter?: PendingUsageMeter | null;
	/**
	 * v5: a paid trial upgrade whose plan change could not apply when the
	 * payment arrived (a job was running, the server was waking...). The
	 * billing mode already switched; the maintenance loop retries the
	 * change and clears this.
	 */
	pendingUpgradePlanId?: string | null;
	polarCustomerId: string | null;
	/** v5 B2 (subscription mode): open Polar checkout of the Static IP add-on. */
	staticIpCheckoutId?: string | null;
	/**
	 * v5 B2 (subscription mode): the add-on was asked for at create; the
	 * panel offers its checkout once the plan is paid.
	 */
	staticIpRequested?: boolean;
	/** v5 B2 (subscription mode): the Static IP add-on's own Polar subscription. */
	staticIpSubscriptionId?: string | null;
	subscriptionId: string | null;
	/** v5 H3: ended VM lifetimes waiting for their whole-hour round-up. */
	vmRoundUps?: VmRoundUp[];
}
