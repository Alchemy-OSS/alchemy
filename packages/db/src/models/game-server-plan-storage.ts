import type { PlanStorageAmounts } from "@alchemy/shared/plan-storage";
import mongoose from "mongoose";

const { Schema } = mongoose;

/**
 * Extra storage of a server on a monthly plan (issue #82,
 * `@alchemy/shared/plan-storage`), with its Polar subscription. Absent on
 * servers that never had it (read as none).
 */
export interface GameServerPlanStorage extends PlanStorageAmounts {
	/** Open checkout of the first GB; null when none. */
	checkoutId: string | null;
	/** Extra GB the open checkout buys. */
	pendingGb: number;
	/** End of the subscription's paid period. */
	periodEnd: Date | null;
	/** When the server was put to sleep because its storage is not paid. */
	stoppedAt: Date | null;
	/** Polar subscription of the storage (one seat per GB). */
	subscriptionId: string | null;
}

export const NO_SERVER_PLAN_STORAGE: GameServerPlanStorage = {
	checkoutId: null,
	diskGb: 0,
	gb: 0,
	lapsedAt: null,
	pendingGb: 0,
	periodEnd: null,
	stoppedAt: null,
	subscriptionId: null,
};

export interface GameServerPlanStorageFields {
	planStorage?: GameServerPlanStorage | null;
}

const planStorageSchema = new Schema<GameServerPlanStorage>(
	{
		checkoutId: { default: null, type: String },
		diskGb: { default: 0, min: 0, type: Number },
		gb: { default: 0, min: 0, type: Number },
		lapsedAt: { default: null, type: Date },
		pendingGb: { default: 0, min: 0, type: Number },
		periodEnd: { default: null, type: Date },
		stoppedAt: { default: null, type: Date },
		subscriptionId: { default: null, type: String },
	},
	{ _id: false }
);

/**
 * No `default: null` on purpose: the fields are written one by one
 * (`planStorage.diskGb`), which MongoDB refuses inside a stored null.
 */
export const gameServerPlanStoragePaths = {
	planStorage: { type: planStorageSchema },
};
