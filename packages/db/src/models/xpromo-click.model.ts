import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Renown cross-promo clicks (`@alchemy/shared/xpromo`): one counter per
 * UTC day, surface and campaign, incremented by `POST /api/xpromo/clicks`.
 * Nothing about the visitor is stored (no user id, IP or user agent), only
 * the count. About a dozen rows a day at most, so no TTL.
 */
export interface XpromoClickFields {
	campaign: string;
	count: number;
	/** `YYYY-MM-DD` (UTC). */
	day: string;
	surface: string;
	updatedAt: Date;
}

const xpromoClickSchema = new Schema<XpromoClickFields>(
	{
		campaign: { required: true, type: String },
		count: { default: 0, type: Number },
		day: { required: true, type: String },
		surface: { required: true, type: String },
		updatedAt: { default: () => new Date(), type: Date },
	},
	{ collection: "xpromo_clicks", versionKey: false }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One counter per day, surface and campaign (upserts never duplicate). */
xpromoClickSchema.index(
	{ day: 1, surface: 1, campaign: 1 },
	{ name: "day_surface_campaign_unique", unique: true }
);

export const XpromoClick: Model<XpromoClickFields> =
	(mongoose.models.XpromoClick as Model<XpromoClickFields> | undefined) ??
	mongoose.model<XpromoClickFields>("XpromoClick", xpromoClickSchema);
