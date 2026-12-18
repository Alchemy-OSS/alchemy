import mongoose, { type Model } from "mongoose";

const { Schema } = mongoose;

/** Kept for 30 days: Polar retries a delivery for about three days. */
export const WEBHOOK_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * One delivered webhook (#64), keyed by the provider's event id (Polar's
 * `webhook-id` header, the same on every retry of one event). A delivery
 * claims the row while it runs (`status: "processing"` with a lease) and
 * marks it `done` after a 2xx; a repeat of a done event is answered
 * without running the handlers again.
 */
export interface WebhookEventFields {
	/** `<source>:<event id>`, e.g. `polar:msg_…`. */
	_id: string;
	createdAt: Date;
	doneAt: Date | null;
	expiresAt: Date;
	lockedUntil: Date | null;
	status: "done" | "processing";
}

const webhookEventSchema = new Schema<WebhookEventFields>(
	{
		_id: { required: true, type: String },
		createdAt: { default: () => new Date(), type: Date },
		doneAt: { default: null, type: Date },
		expiresAt: { required: true, type: Date },
		lockedUntil: { default: null, type: Date },
		status: { enum: ["done", "processing"], required: true, type: String },
	},
	{ collection: "webhook_events", versionKey: false }
);

webhookEventSchema.index(
	{ expiresAt: 1 },
	{ expireAfterSeconds: 0, name: "expiresAt_ttl" }
);

export const WebhookEvent: Model<WebhookEventFields> =
	(mongoose.models.WebhookEvent as Model<WebhookEventFields> | undefined) ??
	mongoose.model<WebhookEventFields>("WebhookEvent", webhookEventSchema);
