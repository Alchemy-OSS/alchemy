import { z } from "zod";

import { CREDITS_CONFIG } from "./credits-config";

/**
 * Adding credits to the wallet: packs and auto top-up.
 *
 *   GET  /api/wallet/packs        -> CreditPacksResponse
 *   POST /api/wallet/checkout     -> CreditCheckoutResponse (body CreditCheckoutInput)
 *   GET  /api/wallet/auto-top-up  -> AutoTopUpDto
 *   PUT  /api/wallet/auto-top-up  -> AutoTopUpDto (body AutoTopUpInput, session only)
 *
 * A pack is a one-time Polar product; paying it credits the `credits` meter
 * once. Auto top-up buys one pack on the customer's saved payment method
 * when the balance falls below their threshold. It starts off, needs the
 * customer's own consent, and stops at their monthly cap.
 */

const LIMITS = CREDITS_CONFIG.autoTopUpLimits;

export const CreditPackDtoSchema = z.object({
	/** Credits the pack adds. */
	credits: z.number().int().positive(),
	id: z.string(),
	/** US cents, before tax. */
	priceCents: z.number().int().positive(),
});
export type CreditPackDto = z.infer<typeof CreditPackDtoSchema>;

export const CreditPacksResponseSchema = z.object({
	/** Packs on sale here, cheapest first. Empty when none can be bought. */
	packs: z.array(CreditPackDtoSchema),
});
export type CreditPacksResponse = z.infer<typeof CreditPacksResponseSchema>;

const packId = z.string().min(1).max(64);

export const CreditCheckoutInputSchema = z.object({ packId });
export type CreditCheckoutInput = z.infer<typeof CreditCheckoutInputSchema>;

export const CreditCheckoutResponseSchema = z.object({
	/** Polar's checkout page. Nothing is paid until the person completes it. */
	checkoutUrl: z.string(),
});
export type CreditCheckoutResponse = z.infer<
	typeof CreditCheckoutResponseSchema
>;

/** Why auto top-up stopped until the customer saves the settings again. */
export const AUTO_TOP_UP_PAUSE_REASONS = [
	/** The saved payment method was declined, is missing, or needs a confirmation. */
	"payment_failed",
	/** Polar does not let this site charge a saved payment method. */
	"not_enabled_by_polar",
	/** The pack's Polar product costs more than the pack, or added no credits. */
	"pack_problem",
	/** A payment for credits was refunded, so nothing is bought until the customer agrees again. */
	"payment_refunded",
] as const;
export type AutoTopUpPauseReason = (typeof AUTO_TOP_UP_PAUSE_REASONS)[number];

export const AutoTopUpDtoSchema = z.object({
	/** False when this site offers no auto top-up. */
	available: z.boolean(),
	enabled: z.boolean(),
	lastTopUpAt: z.string().nullable(),
	/** Most US cents (before tax) auto top-up may charge in one UTC month. */
	monthlyCapCents: z.number(),
	packId: z.string(),
	/** A plain string so older clients still parse a newer reason ({@link AUTO_TOP_UP_PAUSE_REASONS}). */
	pausedReason: z.string().nullable(),
	/** US cents of auto top-ups this UTC month, one still running included. */
	spentCents: z.number(),
	/** Buy a pack when the balance falls below this. */
	thresholdCredits: z.number(),
});
export type AutoTopUpDto = z.infer<typeof AutoTopUpDtoSchema>;

export const AutoTopUpInputSchema = z.object({
	/**
	 * The customer agrees that their saved payment method is charged without
	 * asking each time. Required to be true with `enabled: true`.
	 */
	consent: z.boolean().optional(),
	enabled: z.boolean(),
	monthlyCapCents: z
		.number()
		.int()
		.min(LIMITS.minMonthlyCapCents)
		.max(LIMITS.maxMonthlyCapCents),
	packId,
	thresholdCredits: z
		.number()
		.int()
		.min(LIMITS.minThresholdCredits)
		.max(LIMITS.maxThresholdCredits),
});
export type AutoTopUpInput = z.infer<typeof AutoTopUpInputSchema>;
