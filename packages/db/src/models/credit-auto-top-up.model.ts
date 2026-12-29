import { AUTO_TOP_UP_PAUSE_REASONS } from "@alchemy/shared/credits-top-up";
import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Auto top-up of the credits wallet, one document per account that ever
 * saved the settings (`_id` is the user id). It holds the customer's
 * consent, what auto top-up charged this UTC month, and the one top-up that
 * is running, so two never run at once. Amounts are US cents before tax.
 */
export interface CreditTopUpAttemptFields {
	/** The consent this top-up was started under. */
	consentAt: Date;
	/** Credits Polar had ever credited to the account before this top-up. */
	creditedUnits: number;
	id: string;
	/** Polar's draft order, once it exists; only this order is ever charged. */
	orderId: string | null;
	packId: string;
	priceCents: number;
	startedAt: Date;
}

export interface CreditAutoTopUpFields {
	_id: string;
	attempt: CreditTopUpAttemptFields | null;
	consentAt: Date | null;
	/** `creditedUnits` of the last paid top-up; null before the first one. */
	creditedBefore: number | null;
	enabled: boolean;
	lastTopUpAt: Date | null;
	/** UTC month of `spentCents` (`YYYY-MM`). */
	month: string;
	monthlyCapCents: number;
	packId: string;
	pausedReason: (typeof AUTO_TOP_UP_PAUSE_REASONS)[number] | null;
	spentCents: number;
	thresholdCredits: number;
}

const attemptSchema = new Schema<CreditTopUpAttemptFields>(
	{
		consentAt: { required: true, type: Date },
		creditedUnits: { required: true, type: Number },
		id: { required: true, type: String },
		orderId: { default: null, type: String },
		packId: { required: true, type: String },
		priceCents: { required: true, type: Number },
		startedAt: { required: true, type: Date },
	},
	{ _id: false }
);

const creditAutoTopUpSchema = new Schema<CreditAutoTopUpFields>(
	{
		_id: { required: true, type: String },
		attempt: { default: null, type: attemptSchema },
		consentAt: { default: null, type: Date },
		creditedBefore: { default: null, type: Number },
		enabled: { default: false, type: Boolean },
		lastTopUpAt: { default: null, type: Date },
		month: { default: "", type: String },
		monthlyCapCents: { required: true, type: Number },
		packId: { required: true, type: String },
		pausedReason: {
			default: null,
			enum: [...AUTO_TOP_UP_PAUSE_REASONS, null],
			type: String,
		},
		spentCents: { default: 0, type: Number },
		thresholdCredits: { required: true, type: Number },
	},
	{ collection: "credit_auto_top_ups", versionKey: false }
);

export const CreditAutoTopUp: Model<CreditAutoTopUpFields> =
	(mongoose.models.CreditAutoTopUp as
		| Model<CreditAutoTopUpFields>
		| undefined) ??
	mongoose.model<CreditAutoTopUpFields>(
		"CreditAutoTopUp",
		creditAutoTopUpSchema
	);
