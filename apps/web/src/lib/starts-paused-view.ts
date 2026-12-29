import { STARTS_PAUSED_TEXT } from "@alchemy/shared/client-errors";
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";

/**
 * Starts paused (`features.startsPaused`, `SERVER_STARTS_PAUSED=1` on the
 * API): every control that would start a game is replaced by the pause
 * sentence instead of a button the API refuses with 503 `starts_paused`.
 * Stop, Sleep and Force kill stay.
 */

/** Controls that start a game (`power.start`, `power.restart`, wake). */
const STARTING_ACTIONS: ReadonlySet<string> = new Set([
	"restart",
	"start",
	"wake",
]);

/**
 * Whether starts are paused for this server. A complimentary or adopted
 * server is never paused (`startsSwitchFor` on the API), so it keeps its
 * controls.
 */
export function startsPausedFor(
	features: { startsPaused?: boolean },
	server?: { adopted?: boolean; complimentary?: unknown } | null
): boolean {
	return (
		features.startsPaused === true &&
		!(server?.adopted || server?.complimentary)
	);
}

/** `actions` without the ones that start a game while `paused`. */
export function withoutStarts<T extends string>(
	actions: readonly T[],
	paused: boolean
): T[] {
	return paused
		? actions.filter((action) => !STARTING_ACTIONS.has(action))
		: [...actions];
}

/** Whether pausing hid at least one of `actions` (the pause note shows then). */
export function startsHidden(
	actions: readonly string[],
	paused: boolean
): boolean {
	return paused && actions.some((action) => STARTING_ACTIONS.has(action));
}

/** What an existing server shows in place of Start, Restart and Wake. */
export const SERVER_PAUSED_TEXT = STARTS_PAUSED_TEXT;

/** The short form: the deploy page's Create button and dashboard cards. */
export const PAUSED_SHORT_TEXT = `${STARTS_PAUSED_MESSAGE}.`;
