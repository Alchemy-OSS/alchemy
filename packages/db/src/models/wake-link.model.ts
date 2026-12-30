import mongoose, { type Model, type Types } from "mongoose";

const { Schema } = mongoose;

/** The private wake link of a server (#49): at most one per server. */
export interface WakeLinkFields {
	createdAt: Date;
	/** The owner then: after a change of owner the link is dead. */
	ownerId: string;
	serverId: Types.ObjectId;
	/** Shown again in Settings, so it is kept as it is; it can only wake. */
	token: string;
}

const wakeLinkSchema = new Schema<WakeLinkFields>(
	{
		createdAt: { required: true, type: Date },
		ownerId: { required: true, type: String },
		serverId: { required: true, type: Schema.Types.ObjectId, unique: true },
		token: { required: true, type: String, unique: true },
	},
	{ collection: "wake_link" }
);

export const WakeLink: Model<WakeLinkFields> =
	(mongoose.models.WakeLink as Model<WakeLinkFields> | undefined) ??
	mongoose.model<WakeLinkFields>("WakeLink", wakeLinkSchema);
