import { z } from "zod";

import type { AiModelPrice } from "./credits-config";

/**
 * Credits wallet contract (30 Nov 2026).
 *
 * Each account (the user who pays; the same id is the Polar external
 * customer id) has one wallet. One credit is one US cent. Polar holds the
 * balance on its `credits` meter; the API keeps only a cached copy of it
 * plus the holds of running AI answers and the charges Polar has not
 * counted yet, so it can refuse spending at zero. With
 * `BILLING_MODE=disabled` the wallet is off: nothing is charged and nothing
 * calls Polar.
 *
 *   GET /api/wallet            -> WalletDto
 *   GET /api/wallet/charges    -> WalletChargesResponse (query WalletChargesQuery)
 *
 * Both take a session, or an owner API key scoped to all servers that holds
 * the `billing` permission. Buying credits: `./credits-top-up.ts`.
 *
 * Amounts are whole millicredits inside the API (a thousandth of a credit),
 * so a small AI answer is charged without rounding to a whole cent. The API
 * answers in credits with at most three decimals.
 */

export const MILLICREDITS_PER_CREDIT = 1000;

/** Name of the Polar usage events that draw the credits meter down. */
export const CREDITS_USAGE_EVENT_NAME = "credits.usage";
/** Event metadata property the Polar meter sums (credits, up to three decimals). */
export const CREDITS_METER_PROPERTY = "credits";
/** `external_id` of the Polar meter that holds every credit balance. */
export const CREDITS_METER_EXTERNAL_ID = "credits";

/** A cached Polar balance older than this is read again before an AI answer. */
export const WALLET_REFRESH_AFTER_MS = 60_000;
/**
 * A cached Polar balance older than this is not trusted: spending is
 * refused with `credits_unavailable` until Polar answers again.
 */
export const WALLET_STALE_AFTER_MS = 10 * 60_000;

/** Whole millicredits of a number of credits (rounded up, never undercharges). */
export function creditsToMillicredits(credits: number): number {
	return Math.ceil(credits * MILLICREDITS_PER_CREDIT - 1e-9);
}

/** Credits of a number of millicredits (at most three decimals). */
export function millicreditsToCredits(millicredits: number): number {
	return millicredits / MILLICREDITS_PER_CREDIT;
}

/** Tokens of one AI step or answer as the model reported them. */
export interface AiTokenUsage {
	inputTokens: number;
	outputTokens: number;
}

/**
 * Real provider cost of some tokens, in whole micro dollars (rounded up).
 * A price in dollars per million tokens is micro dollars per token.
 */
export function aiProviderCostMicroUsd(
	price: AiModelPrice,
	usage: AiTokenUsage
): number {
	const input = Math.max(0, usage.inputTokens);
	const output = Math.max(0, usage.outputTokens);
	// One step is one request: a prompt over the long-prompt threshold
	// pays the higher prices for all of its tokens.
	const rates =
		price.longPrompt && input > price.longPrompt.overInputTokens
			? price.longPrompt
			: price;
	const raw =
		input * rates.inputUsdPerMillionTokens +
		output * rates.outputUsdPerMillionTokens;
	return Math.max(0, Math.ceil(raw - 1e-9));
}

/**
 * Millicredits charged for a provider cost: micro dollars times the margin,
 * rounded up (1 credit = 1 cent = 10,000 micro dollars = 1000 millicredits).
 */
export function microUsdToMillicredits(
	microUsd: number,
	margin: number
): number {
	return Math.max(0, Math.ceil((microUsd * margin) / 10 - 1e-9));
}

/** Whole micro dollars of an amount in US dollars (rounded up). */
export function usdToMicroUsd(usd: number): number {
	return Math.ceil(usd * 1_000_000 - 1e-9);
}

/** `YYYY-MM-DD` (UTC) of a date: the day the AI daily cap counts in. */
export function utcDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/** The next midnight UTC after `date` (when the AI daily cap resets). */
export function nextUtcMidnight(date: Date): Date {
	return new Date(
		Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
	);
}

/** `YYYY-MM` (UTC) of a date: the period a credit-paid add-on month counts in. */
export function creditsMonth(date: Date): string {
	return date.toISOString().slice(0, 7);
}

/**
 * Error codes of the wallet routes and of everything that spends credits
 * (`ApiError.error.code`).
 */
export const WALLET_ERROR_CODES = [
	/** 402: not enough credits to start, or Polar's balance is below zero. Buy credits. Details: CreditsEmptyDetails. */
	"credits_empty",
	/** 503: the balance cannot be read from Polar now (or no Polar connection is set up). Try again later. */
	"credits_unavailable",
	/** 503: today's AI budget of the whole site is used up. Details: AiDailyCapDetails. */
	"ai_daily_cap",
	/** 503: the AI model has no price entry, so its cost cannot be measured. */
	"ai_price_missing",
	/** 409: this add-on cannot be paid with credits. */
	"addon_not_credit_paid",
	/** 404: no such credit pack, or it is not on sale here. */
	"credit_pack_unavailable",
	/** 409: this site offers no auto top-up. */
	"auto_top_up_unavailable",
	/** 422: turning auto top-up on needs `consent: true`. */
	"auto_top_up_consent_required",
	/** 422: the monthly cap is lower than the price of the pack. */
	"auto_top_up_cap_too_low",
] as const;
export const WalletErrorCodeSchema = z.enum(WALLET_ERROR_CODES);
export type WalletErrorCode = z.infer<typeof WalletErrorCodeSchema>;

/** `details` of a 402 `credits_empty` answer. */
export const CreditsEmptyDetailsSchema = z.object({
	/** Credits needed to start (the hold of one AI answer, or the add-on price). */
	neededCredits: z.number(),
	/** Credits owed to Polar (its balance is below zero); 0 otherwise. */
	owedCredits: z.number(),
	/** Credits that can be spent now (0 when owed). */
	spendableCredits: z.number(),
});
export type CreditsEmptyDetails = z.infer<typeof CreditsEmptyDetailsSchema>;

/** `details` of a 503 `ai_daily_cap` answer. */
export const AiDailyCapDetailsSchema = z.object({
	/** ISO time of the next midnight UTC, when the AI answers again. */
	resetsAt: z.string(),
});
export type AiDailyCapDetails = z.infer<typeof AiDailyCapDetailsSchema>;

/**
 * What the panel shows for a wallet:
 * - `off`: `BILLING_MODE=disabled`, "Billing is off on this site".
 * - `ok`: credits can be spent.
 * - `empty`: not enough credits for one AI answer; show "Add credits".
 * - `owed`: Polar's balance is below zero (`owedCredits`); spending is refused until it is paid.
 * - `unavailable`: the balance cannot be read from Polar now; spending is refused.
 */
export const WALLET_STATES = [
	"off",
	"ok",
	"empty",
	"owed",
	"unavailable",
] as const;
export const WalletStateSchema = z.enum(WALLET_STATES);
export type WalletState = z.infer<typeof WalletStateSchema>;

export const WalletDtoSchema = z.object({
	/** Credits one AI answer holds while it runs (needed to start one). */
	aiHoldCredits: z.number(),
	/** Polar's balance as last read; null before the first read or with billing off. */
	balanceCredits: z.number().nullable(),
	/** False with `BILLING_MODE=disabled`. */
	billingEnabled: z.boolean(),
	/** Credits held by AI answers that are still running. */
	heldCredits: z.number(),
	/** Credits owed to Polar when its balance is below zero; 0 otherwise. */
	owedCredits: z.number(),
	/** Charges already made that Polar's balance does not show yet. */
	pendingCredits: z.number(),
	/** When Polar's balance was last read (ISO); null when never. */
	refreshedAt: z.string().nullable(),
	/** Credits that can be spent now; null when unknown or billing is off. */
	spendableCredits: z.number().nullable(),
	/** A plain string so older clients still parse a newer state ({@link WALLET_STATES}). */
	state: z.string(),
});
export type WalletDto = z.infer<typeof WalletDtoSchema>;

/** What a charge paid for. */
export const WALLET_CHARGE_KINDS = ["ai", "addon", "purchase", "flex"] as const;
export const WalletChargeKindSchema = z.enum(WALLET_CHARGE_KINDS);
export type WalletChargeKind = z.infer<typeof WalletChargeKindSchema>;

export const WalletChargeDtoSchema = z.object({
	/** ISO time the charge was made. */
	at: z.string(),
	credits: z.number(),
	id: z.string(),
	/** A plain string so older clients still parse a newer kind ({@link WALLET_CHARGE_KINDS}). */
	kind: z.string(),
	/** Short text for people, e.g. "Ask Alchemy". */
	label: z.string(),
	/** True while Polar has not counted the charge yet. */
	pending: z.boolean(),
	/** The server the charge was for, when there is one. */
	serverId: z.string().nullable(),
});
export type WalletChargeDto = z.infer<typeof WalletChargeDtoSchema>;

/** Most recent charges the API keeps per wallet (Polar holds the full history). */
export const WALLET_RECENT_CHARGES_KEPT = 50;
/**
 * Ids of the latest direct debits (add-on months, purchases) the API keeps
 * per wallet, so a retried idempotency key is recognised long after its
 * charge left the recent list. Polar also skips a usage event whose id it
 * has seen, so an older key can never take credits twice.
 */
export const WALLET_DEBIT_IDS_KEPT = 500;

export const WalletChargesQuerySchema = z.object({
	limit: z.coerce
		.number()
		.int()
		.min(1)
		.max(WALLET_RECENT_CHARGES_KEPT)
		.default(20),
});
export type WalletChargesQuery = z.infer<typeof WalletChargesQuerySchema>;

export const WalletChargesResponseSchema = z.object({
	/** Newest first. */
	charges: z.array(WalletChargeDtoSchema),
});
export type WalletChargesResponse = z.infer<typeof WalletChargesResponseSchema>;
