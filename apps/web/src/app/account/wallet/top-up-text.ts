import { CREDITS_CONFIG } from "@alchemy/shared/credits-config";
import type {
	AutoTopUpDto,
	AutoTopUpInput,
	CreditPackDto,
} from "@alchemy/shared/credits-top-up";

import { creditsText, creditsValueText } from "./wallet-text";

/**
 * Words and form rules of "Add credits" and auto top-up on Account >
 * Credits. Pure, so the tests pin every state.
 */

const LIMITS = CREDITS_CONFIG.autoTopUpLimits;
const WHOLE_NUMBER = /^\d{1,9}$/;

/** "US$10.00": US cents as the page writes them. */
export function centsText(cents: number): string {
	return creditsValueText(cents);
}

/** "1,000 credits for US$10.00": one pack in a list. */
export function packText(
	pack: Pick<CreditPackDto, "credits" | "priceCents">
): string {
	return `${creditsText(pack.credits)} for ${centsText(pack.priceCents)}`;
}

/** The auto top-up form as typed: the cap in whole US dollars. */
export interface AutoTopUpDraft {
	consent: boolean;
	enabled: boolean;
	monthlyCapUsd: string;
	packId: string;
	thresholdCredits: string;
}

/** The form for the saved settings. Consent is never ticked beforehand. */
export function autoTopUpDraft(
	saved: AutoTopUpDto,
	packs: readonly CreditPackDto[]
): AutoTopUpDraft {
	const pack = packs.find(({ id }) => id === saved.packId) ?? packs[0];
	return {
		consent: false,
		enabled: saved.enabled,
		monthlyCapUsd: String(Math.floor(saved.monthlyCapCents / 100)),
		packId: pack?.id ?? saved.packId,
		thresholdCredits: String(saved.thresholdCredits),
	};
}

export type AutoTopUpFormResult =
	| { input: AutoTopUpInput; ok: true }
	| { message: string; ok: false };

function refuse(message: string): AutoTopUpFormResult {
	return { message, ok: false };
}

/** A whole number within the bounds, or null. */
function wholeBetween(text: string, min: number, max: number): number | null {
	const typed = text.trim();
	const value = WHOLE_NUMBER.test(typed) ? Number(typed) : Number.NaN;
	return value >= min && value <= max ? value : null;
}

/** What to save, or what is wrong with the form. The API checks it again. */
export function autoTopUpInput(
	draft: AutoTopUpDraft,
	saved: AutoTopUpDto,
	packs: readonly CreditPackDto[]
): AutoTopUpFormResult {
	if (!draft.enabled) {
		const { monthlyCapCents, packId, thresholdCredits } = saved;
		return {
			input: { enabled: false, monthlyCapCents, packId, thresholdCredits },
			ok: true,
		};
	}
	const pack = packs.find(({ id }) => id === draft.packId);
	if (!pack) {
		return refuse("Choose the credits to add.");
	}
	const thresholdCredits = wholeBetween(
		draft.thresholdCredits,
		LIMITS.minThresholdCredits,
		LIMITS.maxThresholdCredits
	);
	if (thresholdCredits === null) {
		return refuse(
			`Enter a balance from ${creditsText(LIMITS.minThresholdCredits)} to ${creditsText(LIMITS.maxThresholdCredits)}.`
		);
	}
	const monthlyCapCents = draftCapCents(draft);
	if (monthlyCapCents === null) {
		return refuse(
			`Enter a monthly limit in whole dollars, from ${centsText(LIMITS.minMonthlyCapCents)} to ${centsText(LIMITS.maxMonthlyCapCents)}.`
		);
	}
	if (monthlyCapCents < pack.priceCents) {
		return refuse(
			`The monthly limit must cover one top-up of ${centsText(pack.priceCents)}.`
		);
	}
	if (!draft.consent) {
		return refuse(
			"Agree to the charges on your saved payment method to turn this on."
		);
	}
	return {
		input: {
			consent: true,
			enabled: true,
			monthlyCapCents,
			packId: pack.id,
			thresholdCredits,
		},
		ok: true,
	};
}

/** The monthly limit of the form in US cents, or null while it is not valid. */
function draftCapCents(draft: AutoTopUpDraft): number | null {
	const usd = wholeBetween(
		draft.monthlyCapUsd,
		LIMITS.minMonthlyCapCents / 100,
		LIMITS.maxMonthlyCapCents / 100
	);
	return usd === null ? null : usd * 100;
}

/** What the customer agrees to, with the amounts of the form. */
export function consentText(
	draft: AutoTopUpDraft,
	packs: readonly CreditPackDto[]
): string {
	const pack = packs.find(({ id }) => id === draft.packId);
	const price = pack ? centsText(pack.priceCents) : "the price above";
	const cap = draftCapCents(draft);
	const limit = cap === null ? "the monthly limit above" : centsText(cap);
	return `I agree that my saved payment method is charged ${price} plus tax for each top-up, up to ${limit} a month before tax, without asking me each time, until I turn this off.`;
}

/** One line about the saved settings: paused, or spent this month. */
export function autoTopUpStatus(saved: AutoTopUpDto): string {
	if (!saved.enabled) {
		return "Auto top-up is off.";
	}
	switch (saved.pausedReason) {
		case null:
			return `${centsText(saved.spentCents)} of ${centsText(saved.monthlyCapCents)} used this month, before tax.`;
		case "payment_failed":
			return "Paused: your saved payment method could not be charged. Add credits once with a card that works, then save this again.";
		case "not_enabled_by_polar":
			return "Paused: saved payment methods can't be charged here right now. Nothing was charged.";
		case "pack_problem":
			return "Paused: something is wrong with these credits on our side. Contact support before you save this again.";
		case "payment_refunded":
			return "Paused: a payment for credits was refunded. Agree and save again to turn it back on.";
		default:
			return "Paused. Save the settings again to turn it back on.";
	}
}
