import { z } from "zod";

import {
	isValidNotificationTarget,
	NOTIFICATION_TARGET_MAX_CHARS,
} from "./notifications";

/**
 * Account webhook (issue #107): one signed webhook per account that hears
 * the server and billing lifecycle of every server the account owns.
 *
 *   GET    /api/account/webhook               -> AccountWebhookResponse
 *   PUT    /api/account/webhook AccountWebhookInput -> SetAccountWebhookResponse
 *   DELETE /api/account/webhook               -> { ok }
 *   POST   /api/account/webhook/rotate-secret -> RotateAccountWebhookSecretResponse
 *   POST   /api/account/webhook/test          -> AccountWebhookTestResponse
 *   GET    /api/account/webhook/deliveries    -> AccountWebhookDeliveriesResponse
 *
 * Deliveries are signed like the webhooks of a server's notifications
 * (`verifyWebhookSignature` in `notifications.ts`).
 */

export const ACCOUNT_WEBHOOK_EVENTS = [
	"server.created",
	/** The first agent of the server connected: it is up for the first time. */
	"server.deployed",
	/** The server became paid (a new payment, or one that ended a suspension). */
	"billing.paid",
	/** The next month of the server's subscription was paid. */
	"billing.renewed",
	/** A renewal failed and the server was stopped for it. */
	"billing.past_due",
	/** The plan was canceled; the server runs until the paid period ends. */
	"billing.canceled",
	/** A payment for the server was refunded in full. */
	"billing.refunded",
	/** The server was stopped because it is not paid. */
	"server.suspended",
	"server.deleted",
] as const;
export const AccountWebhookEventSchema = z.enum(ACCOUNT_WEBHOOK_EVENTS);
export type AccountWebhookEvent = z.infer<typeof AccountWebhookEventSchema>;

/** Attempts of one delivery before it is given up (about two and a half days). */
export const ACCOUNT_WEBHOOK_MAX_ATTEMPTS = 20;
/** Deliveries `GET /api/account/webhook/deliveries` returns, newest first. */
export const ACCOUNT_WEBHOOK_DELIVERIES_LIMIT = 50;
/** Server id of test deliveries; no real server has it. */
export const ACCOUNT_WEBHOOK_TEST_SERVER_ID = "0".repeat(24);

/** Body of an account webhook delivery. */
export const AccountWebhookPayloadSchema = z.object({
	event: AccountWebhookEventSchema,
	/** Delivery id (= `X-Alchemy-Delivery`), the same on every retry. */
	id: z.string(),
	/** ISO time the event happened. */
	occurredAt: z.string(),
	server: z.object({
		/** Your own reference of the server; absent when it has none. */
		externalRef: z.string().optional(),
		id: z.string(),
	}),
	/** True for `POST /api/account/webhook/test` deliveries. */
	test: z.boolean(),
	version: z.literal(1),
});
export type AccountWebhookPayload = z.infer<typeof AccountWebhookPayloadSchema>;

/** PUT /api/account/webhook. */
export const AccountWebhookInputSchema = z
	.object({
		url: z.string().trim().min(1).max(NOTIFICATION_TARGET_MAX_CHARS),
	})
	.superRefine((input, ctx) => {
		if (!isValidNotificationTarget("webhook", input.url)) {
			ctx.addIssue({
				code: "custom",
				message: "Must be a public https URL",
				path: ["url"],
			});
		}
	});
export type AccountWebhookInput = z.input<typeof AccountWebhookInputSchema>;

export const AccountWebhookDtoSchema = z.object({
	createdAt: z.string(),
	id: z.string(),
	lastDeliveredAt: z.string().nullable(),
	/** Why the last attempt failed; null after a delivery. */
	lastError: z.string().nullable(),
	/** The URL's origin; the full address is never returned. */
	targetPreview: z.string(),
	updatedAt: z.string(),
});
export type AccountWebhookDto = z.infer<typeof AccountWebhookDtoSchema>;

export const AccountWebhookResponseSchema = z.object({
	webhook: AccountWebhookDtoSchema.nullable(),
});
export type AccountWebhookResponse = z.infer<
	typeof AccountWebhookResponseSchema
>;

export const SetAccountWebhookResponseSchema = z.object({
	/** Shown once, when the webhook is created; null when only the URL changed. */
	signingSecret: z.string().nullable(),
	webhook: AccountWebhookDtoSchema,
});
export type SetAccountWebhookResponse = z.infer<
	typeof SetAccountWebhookResponseSchema
>;

export const RotateAccountWebhookSecretResponseSchema = z.object({
	/** The new secret, shown once. The old one stops at once. */
	signingSecret: z.string(),
});
export type RotateAccountWebhookSecretResponse = z.infer<
	typeof RotateAccountWebhookSecretResponseSchema
>;

export const AccountWebhookTestResponseSchema = z.object({
	error: z.string().nullable(),
	ok: z.boolean(),
});
export type AccountWebhookTestResponse = z.infer<
	typeof AccountWebhookTestResponseSchema
>;

export const AccountWebhookDeliverySchema = z.object({
	attempts: z.number().int(),
	createdAt: z.string(),
	event: AccountWebhookEventSchema,
	id: z.string(),
	lastError: z.string().nullable(),
	/** When the next attempt is due; null once sent or given up. */
	nextAttemptAt: z.string().nullable(),
	occurredAt: z.string(),
	sentAt: z.string().nullable(),
	serverId: z.string(),
	status: z.enum(["pending", "sent", "failed"]),
});
export type AccountWebhookDelivery = z.infer<
	typeof AccountWebhookDeliverySchema
>;

export const AccountWebhookDeliveriesResponseSchema = z.object({
	deliveries: z.array(AccountWebhookDeliverySchema),
});
export type AccountWebhookDeliveriesResponse = z.infer<
	typeof AccountWebhookDeliveriesResponseSchema
>;
