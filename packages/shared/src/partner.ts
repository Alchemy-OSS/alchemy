import { z } from "zod";

import { CreateServerInputSchema, CreateServerResponseSchema } from "./api";
import { ExternalRefSchema } from "./partner-scope";

/**
 * Servers a platform sells to its own customers (#105), with an operator's
 * API key that carries `partner` in its scope:
 *
 *   POST /api/partner/servers               PartnerCheckoutInput -> PartnerCheckoutResponse
 *   POST /api/partner/servers/{id}/cancel   -> PartnerSubscriptionResponse
 *   POST /api/partner/servers/{id}/resume   -> PartnerSubscriptionResponse
 *   GET  /api/servers?externalRef=…         the servers of one customer (#108)
 *
 * The server belongs to the platform's account. The customer pays on the
 * Polar checkout and gets no Alchemy account and no access to the server.
 */

export const PARTNER_RETURN_URL_MAX = 2000;

const ReturnUrlSchema = z.url().max(PARTNER_RETURN_URL_MAX);

/**
 * The fields of a normal paid create, plus the customer. Strict: a trial or
 * the Static IP add-on is refused instead of silently left out.
 */
export const PartnerCheckoutInputSchema = CreateServerInputSchema.pick({
	acceptEula: true,
	capacityTier: true,
	gameId: true,
	location: true,
	name: true,
	planId: true,
	variables: true,
})
	.extend({
		/** Where the checkout's back link leads. */
		cancelUrl: ReturnUrlSchema,
		/** Who pays, on the Polar checkout. */
		customerEmail: z.string().trim().toLowerCase().max(254).pipe(z.email()),
		externalRef: ExternalRefSchema,
		/** Where the customer lands after the payment. */
		successUrl: ReturnUrlSchema,
	})
	.strict();
export type PartnerCheckoutInput = z.infer<typeof PartnerCheckoutInputSchema>;

/** `checkoutUrl` is null when a repeated request finds the server paid. */
export const PartnerCheckoutResponseSchema = CreateServerResponseSchema;
export type PartnerCheckoutResponse = z.infer<
	typeof PartnerCheckoutResponseSchema
>;

export const PartnerSubscriptionResponseSchema = z.object({
	/** True: the subscription ends with the paid period, and so does the server. */
	cancelAtPeriodEnd: z.boolean(),
	/** End of the paid period (ISO 8601). */
	currentPeriodEnd: z.string().nullable(),
	serverId: z.string(),
});
export type PartnerSubscriptionResponse = z.infer<
	typeof PartnerSubscriptionResponseSchema
>;

/** Query of `GET /api/servers`. */
export const ListServersQuerySchema = z.object({
	/** Only your own servers with this partner reference. */
	externalRef: ExternalRefSchema.optional(),
});
