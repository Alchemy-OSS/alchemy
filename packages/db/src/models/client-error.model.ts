import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/**
 * #98: an error the web app showed to a signed-in person, kept so the error
 * id they paste can still be looked up after the API restarts (container
 * logs do not survive a release). Bounded by a TTL of
 * {@link CLIENT_ERROR_TTL_DAYS} days and by the report route's rate limit.
 * Messages and stacks are scrubbed of secrets before they are stored.
 */
export interface ClientErrorFields {
	apiRequestId?: string;
	apiStatus?: number;
	at: Date;
	build?: string;
	/** The id shown on the error screen. */
	errorId: string;
	kind: string;
	message?: string;
	/** Page address without query, hash or token segments. */
	page?: string;
	stack?: string;
	userAgent?: string;
	userId: string;
}

export const CLIENT_ERROR_TTL_DAYS = 30;

const clientErrorSchema = new Schema<ClientErrorFields>(
	{
		apiRequestId: String,
		apiStatus: Number,
		at: { required: true, type: Date },
		build: String,
		errorId: { required: true, type: String },
		kind: { required: true, type: String },
		message: String,
		page: String,
		stack: String,
		userAgent: String,
		userId: { required: true, type: String },
	},
	{ collection: "client_errors", versionKey: false }
);
clientErrorSchema.index(
	{ at: 1 },
	{ expireAfterSeconds: CLIENT_ERROR_TTL_DAYS * 24 * 60 * 60 }
);
clientErrorSchema.index({ errorId: 1 });

export const ClientError: Model<ClientErrorFields> =
	(mongoose.models.ClientError as Model<ClientErrorFields> | undefined) ??
	mongoose.model<ClientErrorFields>("ClientError", clientErrorSchema);
