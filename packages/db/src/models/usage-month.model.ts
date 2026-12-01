import mongoose, {
	type HydratedDocument,
	type Model,
	type Types,
} from "mongoose";

const { Schema } = mongoose;

/**
 * Money review #3: what one server was billed in one UTC month of usage
 * billing, so the meter can stop at the plan's monthly price (and each
 * add-on at its own). Written with each meter advance, idempotently per
 * advance id (`appliedMeters`). The counters have no schema default: an
 * upsert creates them with `$inc` / `$max` (a default would collide).
 */
export interface UsageMonthFields {
	/** Cents billed per add-on id (each capped at its own monthly price). */
	addonCents?: Record<string, number>;
	/** Advance and round-up ids already counted (the latest few). */
	appliedMeters: string[];
	/** Cents of running and asleep minutes billed (capped at the plan cap). */
	billedCents?: number;
	/** Minutes per meter state recorded for audit but not billed (over the cap). */
	cappedMinutes?: Record<string, number>;
	/** Highest plan monthly price per day of the month ("1" to "31"). */
	dayPrices?: Record<string, number>;
	/** `YYYY-MM` (UTC). */
	month: string;
	serverId: Types.ObjectId;
	userId: string;
}

const usageMonthSchema = new Schema<UsageMonthFields>(
	{
		addonCents: { type: Schema.Types.Mixed },
		appliedMeters: { default: () => [], type: [String] },
		billedCents: { type: Number },
		cappedMinutes: { type: Schema.Types.Mixed },
		dayPrices: { type: Schema.Types.Mixed },
		month: { required: true, type: String },
		serverId: {
			ref: "GameServer",
			required: true,
			type: Schema.Types.ObjectId,
		},
		userId: { required: true, type: String },
	},
	{ collection: "usage_month", minimize: false }
);

/** One ledger per server and month. */
usageMonthSchema.index({ month: 1, serverId: 1 }, { unique: true });

export type UsageMonthDoc = HydratedDocument<UsageMonthFields>;

export const UsageMonth: Model<UsageMonthFields> =
	(mongoose.models.UsageMonth as Model<UsageMonthFields> | undefined) ??
	mongoose.model<UsageMonthFields>("UsageMonth", usageMonthSchema);
