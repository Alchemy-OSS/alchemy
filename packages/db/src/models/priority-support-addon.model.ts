import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

export const PRIORITY_ADDON_STATUSES = ["on", "off"] as const;
export type PrioritySupportAddonStatus =
	(typeof PRIORITY_ADDON_STATUSES)[number];

export const PRIORITY_ADDON_PAY_WITH = ["plan", "credits"] as const;
export type PrioritySupportAddonPayWith =
	(typeof PRIORITY_ADDON_PAY_WITH)[number];

/**
 * An add-on of the whole account (add-ons wave: `priority-support`), one
 * row per user and add-on. Kept next to Better Auth's `user` collection
 * (not in it) so the auth plugins never see or update it.
 */
export interface PrioritySupportAddonFields {
	addonId: string;
	createdAt: Date;
	/**
	 * End of the period paid with credits; null when paid with the plan.
	 * Moved forward by each paid renewal only, so the add-on ends with the
	 * last paid period.
	 */
	paidUntil: Date | null;
	payWith: PrioritySupportAddonPayWith;
	/** When it was last switched on. */
	since: Date;
	/** "on": switched on by the owner (renews); "off": stopped or lapsed. */
	status: PrioritySupportAddonStatus;
	updatedAt: Date;
	userId: string;
}

const prioritySupportAddonSchema = new Schema<PrioritySupportAddonFields>(
	{
		addonId: { required: true, type: String },
		paidUntil: { default: null, type: Date },
		payWith: { enum: PRIORITY_ADDON_PAY_WITH, required: true, type: String },
		since: { required: true, type: Date },
		status: { default: "on", enum: PRIORITY_ADDON_STATUSES, type: String },
		userId: { required: true, type: String },
	},
	{ collection: "priority_support_addons", timestamps: true }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** One row per user and add-on. */
prioritySupportAddonSchema.index(
	{ userId: 1, addonId: 1 },
	{ name: "user_addon_unique", unique: true }
);
/** The operators' list of accounts holding an add-on. */
prioritySupportAddonSchema.index(
	{ addonId: 1, status: 1, paidUntil: 1 },
	{ name: "addon_status_paid" }
);

export const PrioritySupportAddon: Model<PrioritySupportAddonFields> =
	(mongoose.models.PrioritySupportAddon as
		| Model<PrioritySupportAddonFields>
		| undefined) ??
	mongoose.model<PrioritySupportAddonFields>(
		"PrioritySupportAddon",
		prioritySupportAddonSchema
	);
