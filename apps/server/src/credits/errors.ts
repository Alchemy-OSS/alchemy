import type {
	AiDailyCapDetails,
	CreditsEmptyDetails,
	WalletErrorCode,
} from "@alchemy/shared/credits";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { serverBrand } from "../lib/brand";
import { ApiHttpError } from "../lib/errors";

function walletError(
	status: ContentfulStatusCode,
	code: WalletErrorCode,
	message: string,
	details?: unknown
): ApiHttpError {
	return new ApiHttpError(status, code, message, details);
}

/** 402: not enough credits, or Polar's balance is below zero. */
export function creditsEmpty(details: CreditsEmptyDetails): ApiHttpError {
	return walletError(
		402,
		"credits_empty",
		details.owedCredits > 0
			? "Your credits balance is below zero. Add credits to continue."
			: "Not enough credits. Add credits to continue.",
		details
	);
}

/** 503: the balance cannot be read from Polar now; nothing is spent on an unknown balance. */
export function creditsUnavailable(): ApiHttpError {
	return walletError(
		503,
		"credits_unavailable",
		"Your credits balance cannot be checked right now. Try again in a few minutes."
	);
}

/** 503: today's AI budget of the whole site is used up. */
export function aiDailyCap(details: AiDailyCapDetails): ApiHttpError {
	return walletError(
		503,
		"ai_daily_cap",
		`Ask ${serverBrand().name} has reached today's limit. It is back after midnight UTC.`,
		details
	);
}

/** 503: the configured model has no price, so its cost cannot be measured. */
export function aiPriceMissing(model: string): ApiHttpError {
	return walletError(
		503,
		"ai_price_missing",
		`The AI model "${model}" has no price set, so the assistant is off`
	);
}

/** 409: this add-on cannot be paid with credits. */
export function addonNotCreditPaid(addonId: string): ApiHttpError {
	return walletError(
		409,
		"addon_not_credit_paid",
		`The add-on "${addonId}" cannot be paid with credits`
	);
}
