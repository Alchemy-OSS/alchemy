import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Plan add-ons of a server (`@alchemy/shared/plan-addons`): extra memory
 * and extra servers, with the Polar subscription of each on a monthly
 * plan. Absent on servers that never had one (read as none).
 */
export interface GameServerPlanAddons {
	/**
	 * Subscriptions of removed add-ons that end with their period, so their
	 * last invoice is still sent. Their events change nothing here.
	 */
	closingSubscriptionIds: string[];
	/** GB of extra memory the server runs with now. */
	extraMemoryGb: number;
	/** Number of extra servers paid for (their records carry `extraServerOf`). */
	extraServers: number;
	/** Open checkout of the first GB (monthly plans); null when none. */
	memoryCheckoutId: string | null;
	/** GB the open checkout buys (applied when it is paid). */
	memoryPendingGb: number;
	/** End of the extra memory subscription's paid period. */
	memoryPeriodEnd: Date | null;
	/** Polar subscription of the extra memory (one seat per GB). */
	memorySubscriptionId: string | null;
	/**
	 * Cents that wait for the next invoice of the extra memory: charges of
	 * raises less credits. Of the period that ends at `memoryWaitingUntil`.
	 */
	memoryWaitingCents: number;
	memoryWaitingUntil: Date | null;
	/** Open checkout of the first extra servers; null when none. */
	serversCheckoutId: string | null;
	/** Number of extra servers the open checkout buys. */
	serversPendingCount: number;
	/** End of the extra servers subscription's paid period. */
	serversPeriodEnd: Date | null;
	/** Polar subscription of the extra servers (one seat per server). */
	serversSubscriptionId: string | null;
	/** As `memoryWaitingCents`, for the extra servers. */
	serversWaitingCents: number;
	serversWaitingUntil: Date | null;
}

export const NO_SERVER_PLAN_ADDONS: GameServerPlanAddons = {
	closingSubscriptionIds: [],
	extraMemoryGb: 0,
	extraServers: 0,
	memoryCheckoutId: null,
	memoryPendingGb: 0,
	memoryPeriodEnd: null,
	memorySubscriptionId: null,
	memoryWaitingCents: 0,
	memoryWaitingUntil: null,
	serversCheckoutId: null,
	serversPendingCount: 0,
	serversPeriodEnd: null,
	serversSubscriptionId: null,
	serversWaitingCents: 0,
	serversWaitingUntil: null,
};

export const gameServerPlanAddonsSchema = new Schema<GameServerPlanAddons>(
	{
		closingSubscriptionIds: { default: [], type: [String] },
		extraMemoryGb: { default: 0, min: 0, type: Number },
		extraServers: { default: 0, min: 0, type: Number },
		memoryCheckoutId: { default: null, type: String },
		memoryPendingGb: { default: 0, min: 0, type: Number },
		memoryPeriodEnd: { default: null, type: Date },
		memorySubscriptionId: { default: null, type: String },
		memoryWaitingCents: { default: 0, type: Number },
		memoryWaitingUntil: { default: null, type: Date },
		serversCheckoutId: { default: null, type: String },
		serversPendingCount: { default: 0, min: 0, type: Number },
		serversPeriodEnd: { default: null, type: Date },
		serversSubscriptionId: { default: null, type: String },
		serversWaitingCents: { default: 0, type: Number },
		serversWaitingUntil: { default: null, type: Date },
	},
	{ _id: false }
);
