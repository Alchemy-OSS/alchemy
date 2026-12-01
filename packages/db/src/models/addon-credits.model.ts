import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

export const ADDON_CREDITS_STATUSES = [
	"active",
	"payment_needed",
	"removed",
	"stopped",
] as const;
export type AddonCreditsStatus = (typeof ADDON_CREDITS_STATUSES)[number];

/**
 * A credit-paid add-on (add-ons wave, decision 2): one charge a month from
 * the account's wallet for the whole quantity. One document per account,
 * server (null for an account add-on) and add-on; the renewal chore charges
 * the due ones. Rules in `apps/server/src/addons/credits-renewal.ts`.
 */
export interface AddonCreditsFields {
	accountId: string;
	addonId: string;
	/** First period start; every next charge falls on the same day of the month. */
	anchor: Date;
	/** Next charge (end of the paid period). */
	nextChargeAt: Date;
	/** Highest quantity paid for the current period (null: `quantity`). */
	paidQuantity: number | null;
	/** When a renewal first found too few credits (null when paid). */
	paymentNeededSince: Date | null;
	/** Periods charged so far (the first one at start). */
	periodsCharged: number;
	quantity: number;
	serverId: string | null;
	status: AddonCreditsStatus;
	updatedAt: Date;
}

const addonCreditsSchema = new Schema<AddonCreditsFields>(
	{
		accountId: { required: true, type: String },
		addonId: { required: true, type: String },
		anchor: { required: true, type: Date },
		nextChargeAt: { required: true, type: Date },
		paidQuantity: { default: null, type: Number },
		paymentNeededSince: { default: null, type: Date },
		periodsCharged: { min: 1, required: true, type: Number },
		quantity: { min: 1, required: true, type: Number },
		serverId: { default: null, type: String },
		status: { default: "active", enum: ADDON_CREDITS_STATUSES, type: String },
		updatedAt: { default: Date.now, type: Date },
	},
	{ collection: "addon_credits" }
);

/** One subscription per account, server and add-on. */
addonCreditsSchema.index(
	{ accountId: 1, addonId: 1, serverId: 1 },
	{ unique: true }
);
/** The renewal chore's scan: live subscriptions by their next charge. */
addonCreditsSchema.index({ status: 1, nextChargeAt: 1 });

export const AddonCredits: Model<AddonCreditsFields> =
	(mongoose.models.AddonCredits as Model<AddonCreditsFields> | undefined) ??
	mongoose.model<AddonCreditsFields>("AddonCredits", addonCreditsSchema);
