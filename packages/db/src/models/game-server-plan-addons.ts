import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Plan add-ons of a server (`@alchemy/shared/plan-addons`): extra memory
 * and extra servers, with the Polar subscription of each on a monthly
 * plan. Absent on servers that never had one (read as none).
 */
export interface GameServerPlanAddons {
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
	/** Open checkout of the first extra servers; null when none. */
	serversCheckoutId: string | null;
	/** Number of extra servers the open checkout buys. */
	serversPendingCount: number;
	/** End of the extra servers subscription's paid period. */
	serversPeriodEnd: Date | null;
	/** Polar subscription of the extra servers (one seat per server). */
	serversSubscriptionId: string | null;
}

export const NO_SERVER_PLAN_ADDONS: GameServerPlanAddons = {
	extraMemoryGb: 0,
	extraServers: 0,
	memoryCheckoutId: null,
	memoryPendingGb: 0,
	memoryPeriodEnd: null,
	memorySubscriptionId: null,
	serversCheckoutId: null,
	serversPendingCount: 0,
	serversPeriodEnd: null,
	serversSubscriptionId: null,
};

export const gameServerPlanAddonsSchema = new Schema<GameServerPlanAddons>(
	{
		extraMemoryGb: { default: 0, min: 0, type: Number },
		extraServers: { default: 0, min: 0, type: Number },
		memoryCheckoutId: { default: null, type: String },
		memoryPendingGb: { default: 0, min: 0, type: Number },
		memoryPeriodEnd: { default: null, type: Date },
		memorySubscriptionId: { default: null, type: String },
		serversCheckoutId: { default: null, type: String },
		serversPendingCount: { default: 0, min: 0, type: Number },
		serversPeriodEnd: { default: null, type: Date },
		serversSubscriptionId: { default: null, type: String },
	},
	{ _id: false }
);
