import type {
	AccountWebhookDeliveriesResponse,
	AccountWebhookInput,
	AccountWebhookResponse,
	AccountWebhookTestResponse,
	RotateAccountWebhookSecretResponse,
	SetAccountWebhookResponse,
} from "@alchemy/shared/account-webhook";

import { type Json, request } from "@/lib/api-request";

/** The `/api/account/webhook` calls (#107): one signed webhook per account. */
export const accountWebhookApi = {
	/** The last deliveries, newest first. Test deliveries are not among them. */
	deliveries: () =>
		request<AccountWebhookDeliveriesResponse>(
			"GET",
			"/account/webhook/deliveries"
		),
	get: () => request<AccountWebhookResponse>("GET", "/account/webhook"),
	remove: () => request<{ ok: true }>("DELETE", "/account/webhook"),
	/** A new signing secret; the old one stops at once. */
	rotateSecret: () =>
		request<RotateAccountWebhookSecretResponse>(
			"POST",
			"/account/webhook/rotate-secret"
		),
	/** Creates the webhook (with a secret) or only changes its URL (without). */
	set: (input: AccountWebhookInput) =>
		request<SetAccountWebhookResponse>(
			"PUT",
			"/account/webhook",
			input as Json
		),
	/** Sends one signed test request now. */
	test: () =>
		request<AccountWebhookTestResponse>("POST", "/account/webhook/test"),
};
