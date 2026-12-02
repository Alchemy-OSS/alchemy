import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Price watch: one published price book version (`PriceBook` in
 * `@alchemy/shared/price-book`). Version 0 (the static seed) is never
 * stored. A version is `pending` until its prices are live in Polar (the
 * Polar sync), then `live`; the newest live version is the platform's
 * prices. Without Polar (billing off) a version is live at once.
 */
export interface PriceBookChangeFields {
	field: string;
	id: string;
	kind: "plan" | "addon";
	marginBefore: number;
	newCents: number;
	oldCents: number;
	targetMargin: number;
	zone: string | null;
}

export interface PriceBookVersionFields {
	addons: Record<
		string,
		{ priceHourlyCents: number; priceMonthlyCents: number }
	>;
	/** What changed against the version before. */
	changes: PriceBookChangeFields[];
	/** When the notices of this version were created (null: not yet). */
	noticesCreatedAt: Date | null;
	/** Subscriptions given a notice of this version's new prices. */
	noticesSent: number;
	plans: Record<
		string,
		{
			priceHibernatedHourlyCents: number;
			priceHourlyCents: number;
			priceMonthlyCents: number;
		}
	>;
	polar: {
		/** When the last Polar sync was tried (retry backoff). */
		attemptedAt: Date | null;
		attempts: number;
		lastError: string | null;
		/** `superseded`: a newer version went live before this one did. */
		status: "pending" | "live" | "superseded";
		syncedAt: Date | null;
	};
	publishedAt: Date;
	version: number;
}

const priceBookVersionSchema = new Schema<PriceBookVersionFields>(
	{
		addons: { required: true, type: Schema.Types.Mixed },
		changes: { default: () => [], type: Schema.Types.Mixed },
		noticesCreatedAt: { default: null, type: Date },
		noticesSent: { default: 0, type: Number },
		plans: { required: true, type: Schema.Types.Mixed },
		polar: {
			attemptedAt: { default: null, type: Date },
			attempts: { default: 0, type: Number },
			lastError: { default: null, type: String },
			status: {
				default: "pending",
				enum: ["pending", "live", "superseded"],
				type: String,
			},
			syncedAt: { default: null, type: Date },
		},
		publishedAt: { required: true, type: Date },
		version: { required: true, type: Number },
	},
	{ collection: "price_books", minimize: false, versionKey: false }
);

priceBookVersionSchema.index({ version: 1 }, { unique: true });
priceBookVersionSchema.index({ "polar.status": 1, version: -1 });

export const PriceBookVersion: Model<PriceBookVersionFields> =
	(mongoose.models.PriceBookVersion as
		| Model<PriceBookVersionFields>
		| undefined) ??
	mongoose.model<PriceBookVersionFields>(
		"PriceBookVersion",
		priceBookVersionSchema
	);
