import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Price watch: a price rise pending for one existing subscription. The
 * customer is emailed the old and new price and the date; the subscription
 * keeps its old price until its first renewal at least 30 days after the
 * notice (`effectiveAt`), when the new price applies in Polar.
 *
 * `pending` (email not sent yet) → `notified` → `scheduled` (Polar moves
 * the subscription to the new price at the renewal) → `applied`; or
 * `superseded` by a later rise of the same subscription, or `canceled`
 * when the subscription ended first.
 */
export type PriceNoticeStatus =
	| "pending"
	| "notified"
	| "scheduled"
	| "applied"
	| "superseded"
	| "canceled";

export interface PriceNoticeLine {
	/** The price field (`priceMonthlyCents`, ...). */
	field: string;
	kind: "plan" | "addon";
	/** e.g. "Spark plan, per month". */
	label: string;
	newCents: number;
	oldCents: number;
}

export interface PriceNoticeFields {
	/** When the last email or Polar call was tried (retry backoff). */
	attemptedAt: Date | null;
	attempts: number;
	bookVersion: number;
	createdAt: Date;
	/** The renewal the new price applies from (null until the notice is sent). */
	effectiveAt: Date | null;
	lastError: string | null;
	lines: PriceNoticeLine[];
	/** When the email went out (the 30 days count from here). */
	noticeAt: Date | null;
	/** `plan:<id>` or `addon:<id>`: the Polar product of the subscription. */
	productKey: string;
	serverId: string;
	status: PriceNoticeStatus;
	subscriptionId: string;
	userId: string;
}

const priceNoticeSchema = new Schema<PriceNoticeFields>(
	{
		attemptedAt: { default: null, type: Date },
		attempts: { default: 0, type: Number },
		bookVersion: { required: true, type: Number },
		createdAt: { default: () => new Date(), type: Date },
		effectiveAt: { default: null, type: Date },
		lastError: { default: null, type: String },
		lines: { default: () => [], type: Schema.Types.Mixed },
		noticeAt: { default: null, type: Date },
		productKey: { required: true, type: String },
		serverId: { required: true, type: String },
		status: {
			default: "pending",
			enum: [
				"pending",
				"notified",
				"scheduled",
				"applied",
				"superseded",
				"canceled",
			],
			type: String,
		},
		subscriptionId: { required: true, type: String },
		userId: { required: true, type: String },
	},
	{ collection: "price_notices", versionKey: false }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One notice per subscription and price book version. */
priceNoticeSchema.index(
	{ subscriptionId: 1, bookVersion: 1 },
	{ name: "subscription_version_unique", unique: true }
);
priceNoticeSchema.index({ status: 1, effectiveAt: 1 });

export const PriceNotice: Model<PriceNoticeFields> =
	(mongoose.models.PriceNotice as Model<PriceNoticeFields> | undefined) ??
	mongoose.model<PriceNoticeFields>("PriceNotice", priceNoticeSchema);
