import mongoose from "mongoose";

import type { GameServerFlex } from "./game-server-flex";

const { Schema } = mongoose;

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
	/**
	 * Money review #3: minutes of this advance over the monthly cap, per
	 * meter state (the last minutes of the advance); kept for audit, never
	 * sent to Polar. Absent: nothing capped.
	 */
	capped?: Record<string, number>;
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
	/** Money review #3: round-up minutes over the monthly cap (set once). */
	capped?: number;
	createdAt: Date;
	endedAt: Date;
	id: string;
	planId: string;
	userId: string;
}

/**
 * Billing fields of a game server added by the money review (30 Nov
 * 2026), kept here so `game-server.model.ts` only lists them. Every field
 * is optional: records written before it read as "not set".
 */

/** Money review #2: the final offsite backup of an unpaid server. */
export interface UnpaidFinalBackup {
	/** Agent backup id once `backup.create` answered; null while waking. */
	backupId: string | null;
	/** #209: when the owner was told that making it failed (told once). */
	failureToldAt?: Date | null;
	/** When the final backup step started (the wake was queued). */
	startedAt: Date;
}

/** A trial-upgrade checkout opened for a server and not paid yet (#89). */
export interface UpgradeCheckout {
	checkoutId: string;
	planId: string;
}

/** #218: a plan change whose difference goes on the next invoice. */
export interface PlanDifference {
	/** Only counts while this is the bound subscription. */
	subscriptionId: string;
	/** When that invoice is made and paid at the latest. */
	until: Date;
}

export interface GameServerBillingReview {
	/**
	 * Issue #107: the canceled subscription the account webhook was told
	 * about, so its end is not a second event. Null once it is resumed.
	 */
	canceledSubscriptionId?: string | null;
	/**
	 * Issue #165: the subscription set to end at `currentPeriodEnd` (canceled
	 * at period end). Only counts while it is the bound `subscriptionId`, so
	 * a new subscription clears it. Null once the cancellation is taken back.
	 */
	endingSubscriptionId?: string | null;
	/** #117: the hours of a Flex server paid from credit; null / absent otherwise. */
	flex?: GameServerFlex | null;
	/**
	 * #265: every subscription that ever paid for the server's plan. It stays
	 * when `subscriptionId` is cleared, so a late event of one is never taken
	 * for a payment that bought nothing (which is refunded).
	 */
	paidSubscriptionIds?: string[];
	/** #218: a plan change that is not invoiced yet; null / absent: none. */
	planDifference?: PlanDifference | null;
	/** Issue #107: refunded Polar orders the account webhook was told about. */
	refundedOrderIds?: string[];
	/** #211: paid subscriptions that fit no server, told to the operators. */
	rejectedSubscriptionIds?: string[];
	/**
	 * Issue #107: when Polar created the newest renewal order the account
	 * webhook was told about.
	 */
	renewedOrderAt?: Date | null;
	/**
	 * Money review #5: when the owner of a server created before the Static
	 * IP add-on was told that its Floating IP will be billed; billing starts
	 * `STATIC_IP_NOTICE_DAYS` later. Null / absent: not told yet.
	 */
	staticIpNoticeAt?: Date | null;
	/** Money review #2: the final backup step of an unpaid server. */
	unpaidFinalBackup?: UnpaidFinalBackup | null;
	/**
	 * #210: since when the server is kept because its owner's payment is
	 * refused (`unpaidKept` is true meanwhile). Null / absent: not held.
	 */
	unpaidHeldAt?: Date | null;
	/**
	 * True: suspended with the promise that its files are kept, never deleted
	 * for being unpaid. False: deleted after the grace period. Null / absent:
	 * not suspended, or suspended before this mark existed.
	 */
	unpaidKept?: boolean | null;
	/**
	 * Money review #2: when the server was suspended because billing lapsed;
	 * it is deleted `UNPAID_GRACE_DAYS` later. Cleared by a payment.
	 */
	unpaidSince?: Date | null;
	/** Money review #2: warning days (0, 7, 13) already emailed. */
	unpaidWarnings?: number[];
	/**
	 * #89: every trial-upgrade checkout still open for the server, newest
	 * last. A paid one is honoured even when a newer checkout replaced
	 * `checkoutId`, and leaves the list once it is bound.
	 */
	upgradeCheckouts?: UpgradeCheckout[];
}

export interface GameServerBilling extends GameServerBillingReview {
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

/** Schema paths of {@link GameServerBillingReview} (spread into `billing`). */
export const gameServerBillingReviewPaths = {
	canceledSubscriptionId: { type: String },
	endingSubscriptionId: { type: String },
	flex: { default: null, type: Schema.Types.Mixed },
	paidSubscriptionIds: { default: undefined, type: [String] },
	planDifference: { type: Schema.Types.Mixed },
	refundedOrderIds: { default: undefined, type: [String] },
	rejectedSubscriptionIds: { default: undefined, type: [String] },
	renewedOrderAt: { type: Date },
	staticIpNoticeAt: { default: null, type: Date },
	unpaidFinalBackup: { default: null, type: Schema.Types.Mixed },
	unpaidHeldAt: { type: Date },
	unpaidKept: { type: Boolean },
	unpaidSince: { default: null, type: Date },
	unpaidWarnings: { default: () => [], type: [Number] },
	upgradeCheckouts: { default: undefined, type: [Schema.Types.Mixed] },
};
