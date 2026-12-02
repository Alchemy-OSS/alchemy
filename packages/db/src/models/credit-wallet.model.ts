import { WALLET_CHARGE_KINDS } from "@alchemy/shared/credits";
import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * Credits wallet cache (30 Nov 2026), one document per account (`_id` is
 * the user id, also the Polar external customer id). Polar holds the
 * balance; this is only its cached copy plus the holds of running AI
 * answers and the usage outbox (charges Polar has not counted yet), so the
 * API can refuse spending at zero without a Polar round trip. Never a
 * ledger: each refresh replaces `balanceMc` with Polar's number.
 * Amounts are millicredits (1 credit = 1 US cent = 1000 millicredits).
 */
export interface CreditHoldFields {
	amount: number;
	at: Date;
	id: string;
}

export interface CreditChargeFields {
	amount: number;
	at: Date;
	id: string;
	kind: (typeof WALLET_CHARGE_KINDS)[number];
	label: string;
	serverId: string | null;
}

export interface CreditOutboxFields extends CreditChargeFields {
	attempts: number;
	lastError: string | null;
	nextAttemptAt: Date | null;
	sentAt: Date | null;
}

export interface CreditWalletFields {
	_id: string;
	balanceMc: number | null;
	/** Ids of the latest direct debits (add-on months, purchases), newest last. */
	debitIds: string[];
	holds: CreditHoldFields[];
	outbox: CreditOutboxFields[];
	recent: CreditChargeFields[];
	refreshedAt: Date | null;
}

const chargeFields = {
	amount: { required: true, type: Number },
	at: { required: true, type: Date },
	id: { required: true, type: String },
	kind: { enum: WALLET_CHARGE_KINDS, required: true, type: String },
	label: { required: true, type: String },
	serverId: { default: null, type: String },
} as const;

const holdSchema = new Schema<CreditHoldFields>(
	{
		amount: { required: true, type: Number },
		at: { required: true, type: Date },
		id: { required: true, type: String },
	},
	{ _id: false }
);

const chargeSchema = new Schema<CreditChargeFields>(chargeFields, {
	_id: false,
});

const outboxSchema = new Schema<CreditOutboxFields>(
	{
		...chargeFields,
		attempts: { default: 0, type: Number },
		lastError: { default: null, type: String },
		nextAttemptAt: { default: null, type: Date },
		sentAt: { default: null, type: Date },
	},
	{ _id: false }
);

const creditWalletSchema = new Schema<CreditWalletFields>(
	{
		_id: { required: true, type: String },
		balanceMc: { default: null, type: Number },
		debitIds: { default: [], type: [String] },
		holds: { default: [], type: [holdSchema] },
		outbox: { default: [], type: [outboxSchema] },
		recent: { default: [], type: [chargeSchema] },
		refreshedAt: { default: null, type: Date },
	},
	{ collection: "credit_wallets", versionKey: false }
);

// Key order matters (equality first): biome's useSortedKeys is off here.
/** The usage outbox loop: charges not sent yet, by backoff. */
creditWalletSchema.index({ "outbox.sentAt": 1, "outbox.nextAttemptAt": 1 });

export const CreditWallet: Model<CreditWalletFields> =
	(mongoose.models.CreditWallet as Model<CreditWalletFields> | undefined) ??
	mongoose.model<CreditWalletFields>("CreditWallet", creditWalletSchema);
