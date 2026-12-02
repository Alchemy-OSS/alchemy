import { isKnownCampaign } from "@alchemy/shared/tentpoles";
import type { XpromoClickInput, XpromoPromoDto } from "@alchemy/shared/xpromo";

/**
 * View helpers of the Renown cross-promo surfaces (`components/xpromo.tsx`).
 * Pure, so the components and their tests share them.
 */

/** The TF2 cards (wizard and panel) only show for TF2. */
export function showsTf2Promo(gameId: string | null | undefined): boolean {
	return gameId === "tf2";
}

/** The click to count, or null when the API would refuse the campaign. */
export function xpromoClick(promo: XpromoPromoDto): XpromoClickInput | null {
	return isKnownCampaign(promo.campaign)
		? { campaign: promo.campaign, surface: promo.surface }
		: null;
}

/** localStorage key of the dismissed dashboard banners (one list). */
export const XPROMO_DISMISSED_KEY = "alchemy:xpromo-dismissed";
/** Campaigns remembered; older ones are long over. */
const MAX_DISMISSED = 20;

/** Dismissed campaigns from storage; anything unreadable is an empty list. */
export function parseDismissed(raw: string | null): string[] {
	if (!raw) {
		return [];
	}
	try {
		const value: unknown = JSON.parse(raw);
		return Array.isArray(value)
			? value
					.filter((item): item is string => typeof item === "string")
					.slice(-MAX_DISMISSED)
			: [];
	} catch {
		return [];
	}
}

/** The list after dismissing `campaign` (newest last, bounded). */
export function withDismissed(
	list: readonly string[],
	campaign: string
): string[] {
	return [...list.filter((item) => item !== campaign), campaign].slice(
		-MAX_DISMISSED
	);
}

/**
 * The dashboard banner shows only during a tentpole (`loud`; the API
 * answers null otherwise) and until its campaign is dismissed. A new
 * tentpole is a new campaign, so it shows again.
 */
export function bannerVisible(
	promo: XpromoPromoDto | null | undefined,
	dismissed: readonly string[]
): promo is XpromoPromoDto {
	return Boolean(promo?.loud) && !dismissed.includes(promo?.campaign ?? "");
}
