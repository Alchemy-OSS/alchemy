import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/**
 * - "active": on, billed every minute.
 * - "ended": switched off at `endedAt`; minutes up to then are still being
 *   reported.
 * - "closed": every minute was reported.
 */
export const ACCOUNT_ADDON_STATUSES = ["active", "ended", "closed"] as const;
export type AccountAddonStatus = (typeof ACCOUNT_ADDON_STATUSES)[number];

/** The advance being reported to Polar (resent as it is until acknowledged). */
export interface AccountAddonPendingEvent {
	from: Date;
	/** Event id: the same advance is never billed twice. */
	id: string;
	/** Unit-minutes of the advance. */
	minutes: number;
	to: Date;
}

/**
 * An account add-on paid with the plan under usage billing (priority
 * support): one row per period with a fixed number of units. Changing the
 * units ends the row and opens a new one, so each row bills one count.
 */
export interface AccountAddonFields {
	/** The account (Polar `externalCustomerId`). */
	accountId: string;
	addonId: string;
	/** Failed report attempts since the last success. */
	attempts: number;
	/** When it was switched off; null while active. */
	endedAt: Date | null;
	lastError: string | null;
	/** Minutes up to here are metered (advanced with a compare-and-set). */
	meteredThrough: Date;
	/** Earliest next report attempt; null = as soon as possible. */
	nextAttemptAt: Date | null;
	pending: AccountAddonPendingEvent | null;
	startedAt: Date;
	status: AccountAddonStatus;
	units: number;
}

const accountAddonSchema = new Schema<AccountAddonFields>(
	{
		accountId: { required: true, type: String },
		addonId: { required: true, type: String },
		attempts: { default: 0, type: Number },
		endedAt: { default: null, type: Date },
		lastError: { default: null, type: String },
		meteredThrough: { required: true, type: Date },
		nextAttemptAt: { default: null, type: Date },
		pending: { default: null, type: Schema.Types.Mixed },
		startedAt: { required: true, type: Date },
		status: { default: "active", enum: ACCOUNT_ADDON_STATUSES, type: String },
		units: { min: 1, required: true, type: Number },
	},
	{ collection: "account_addons" }
);

/** At most one active row per account and add-on. */
accountAddonSchema.index(
	{ accountId: 1, addonId: 1 },
	{ partialFilterExpression: { status: "active" }, unique: true }
);
/** The meter's scan: rows not closed whose backoff elapsed. */
accountAddonSchema.index({ status: 1, nextAttemptAt: 1 });

export type AccountAddonDoc = HydratedDocument<AccountAddonFields>;
export type AccountAddonLean = AccountAddonFields & { _id: Types.ObjectId };

export const AccountAddon: Model<AccountAddonFields> =
	(mongoose.models.AccountAddon as Model<AccountAddonFields> | undefined) ??
	mongoose.model<AccountAddonFields>("AccountAddon", accountAddonSchema);
