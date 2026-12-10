import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import type { GameDefinition } from "@alchemy/shared/games";
import {
	formatCents,
	USAGE_MINIMUM_MONTHLY_CENTS,
} from "@alchemy/shared/plans";

/**
 * Shared customer copy (v4 U9): one setup-time phrase, game lists built
 * from the catalog, and no provider jargon.
 */

/**
 * How long a wake takes, as shown everywhere in the product (v5 H10: no
 * "under a minute" promise; a wake re-creates the VM and starts the game).
 */
export const READY_IN = "a few minutes";

/** Longest first boot of any game, for game-agnostic copy. */
export const MAX_FIRST_BOOT_MINUTES = Math.max(
	...OFFERED_GAME_LIST.map((game) => game.firstBootMinutes ?? 0)
);

/**
 * First-boot time of a game (v5 H10): create → joinable, image pull and
 * game download included ("up to 6 minutes"). Falls back to {@link READY_IN}.
 */
export function firstBootText(
	game: Pick<GameDefinition, "firstBootMinutes"> | undefined
): string {
	const minutes = game?.firstBootMinutes;
	if (!minutes) {
		return READY_IN;
	}
	return `up to ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/**
 * Tax note (pricing v3): every Polar price is tax-exclusive, so local tax
 * (VAT or sales tax) is added on top at checkout. Shown wherever a price
 * leads to a purchase.
 */
export const PLUS_LOCAL_TAX = "Prices in USD, plus local tax.";

/** Usage billing rounding (v5 H3): Hetzner bills each VM per started hour. */
export const BILLED_PER_STARTED_HOUR =
	"Billed per started hour: each wake counts at least one full running hour.";

/** Usage billing minimum (v5 user decision), shown on every usage surface. */
export const USAGE_MINIMUM_NOTE = `${formatCents(USAGE_MINIMUM_MONTHLY_CENTS)} monthly minimum: if a month's usage comes to less, the difference is charged.`;

/** Compact form of {@link USAGE_MINIMUM_NOTE} for tight spaces ("$3.00/mo min"). */
export const USAGE_MINIMUM_SHORT = `${formatCents(USAGE_MINIMUM_MONTHLY_CENTS)}/mo min`;

/**
 * Most games a sentence names one by one. A longer catalog is named by its
 * first games and "and 8 more", so no sentence lists twelve games.
 */
export const GAME_SENTENCE_MAX_NAMES = 4;

/**
 * "Minecraft: Java Edition, Minecraft: Bedrock Edition, Counter-Strike 2
 * and Team Fortress 2", or "A, B, C, D and 8 more" for a longer list.
 */
export function gameNamesSentence(
	games: readonly { name: string }[] = OFFERED_GAME_LIST,
	maxNames: number = GAME_SENTENCE_MAX_NAMES
): string {
	const names = games.map((game) => game.name);
	if (names.length > maxNames) {
		const rest = names.length - maxNames;
		return `${names.slice(0, maxNames).join(", ")} and ${rest} more`;
	}
	if (names.length <= 1) {
		return names.join("");
	}
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Short names ("Minecraft Java, Bedrock, CS2 and TF2") for tight spaces. */
export function shortGameNamesSentence(
	games: readonly { shortName: string }[] = OFFERED_GAME_LIST,
	maxNames: number = GAME_SENTENCE_MAX_NAMES
): string {
	return gameNamesSentence(
		games.map((game) => ({ name: game.shortName })),
		maxNames
	);
}

/**
 * Short names joined by a separator for a one-line list (social card):
 * "CS2 · Bedrock · Minecraft · TF2 · 8 more".
 */
export function shortGameNamesLine(
	separator: string,
	games: readonly { shortName: string }[] = OFFERED_GAME_LIST,
	maxNames: number = GAME_SENTENCE_MAX_NAMES
): string {
	const names = games.slice(0, maxNames).map((game) => game.shortName);
	const rest = games.length - names.length;
	return [...names, ...(rest > 0 ? [`${rest} more`] : [])].join(separator);
}
