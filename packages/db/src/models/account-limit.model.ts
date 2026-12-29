import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * #108: an account an operator gave its own server limit. One row per
 * account (`_id` is the user's id); no row = `MAX_SERVERS_PER_USER`.
 */
export interface AccountLimitFields {
	_id: string;
	maxServers: number;
	/** Why, as the operator wrote it. */
	reason: string;
	updatedAt: Date;
	/** The operator's user id. */
	updatedBy: string;
}

const accountLimitSchema = new Schema<AccountLimitFields>(
	{
		_id: { required: true, type: String },
		maxServers: { required: true, type: Number },
		reason: { required: true, type: String },
		updatedAt: { required: true, type: Date },
		updatedBy: { required: true, type: String },
	},
	{ collection: "accountlimits", versionKey: false }
);

export const AccountLimit: Model<AccountLimitFields> =
	(mongoose.models.AccountLimit as Model<AccountLimitFields> | undefined) ??
	mongoose.model<AccountLimitFields>("AccountLimit", accountLimitSchema);
