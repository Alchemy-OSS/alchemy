import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * A Polar subscription that must end but whose revoke failed (#64 retry
 * queue): retried by maintenance with backoff, so a deleted server is
 * never billed on. After the last attempt it stays as `dead` (dead
 * letter) and is alerted for a person to end by hand.
 */
export interface PendingRevokeFields {
	/** The Polar subscription id. */
	_id: string;
	/** #218: end it at its period end, an amount still has to be invoiced. */
	atPeriodEnd?: boolean;
	attempts: number;
	createdAt: Date;
	lastError: string | null;
	nextAttemptAt: Date;
	reason: string;
	serverId: string | null;
	status: "dead" | "pending";
}

const pendingRevokeSchema = new Schema<PendingRevokeFields>(
	{
		_id: { required: true, type: String },
		atPeriodEnd: { type: Boolean },
		attempts: { default: 0, type: Number },
		createdAt: { default: () => new Date(), type: Date },
		lastError: { default: null, type: String },
		nextAttemptAt: { required: true, type: Date },
		reason: { required: true, type: String },
		serverId: { default: null, type: String },
		status: { default: "pending", enum: ["dead", "pending"], type: String },
	},
	{ collection: "pending_revokes", versionKey: false }
);

pendingRevokeSchema.index(
	{ status: 1, nextAttemptAt: 1 },
	{ name: "status_next_attempt" }
);

export const PendingRevoke: Model<PendingRevokeFields> =
	(mongoose.models.PendingRevoke as Model<PendingRevokeFields> | undefined) ??
	mongoose.model<PendingRevokeFields>("PendingRevoke", pendingRevokeSchema);
