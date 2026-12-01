import { PLAYERS_POLL_INTERVAL_MS } from "@alchemy/shared/protocol";
import type {
	UnresponsiveAction,
	UnresponsiveSettingsDto,
} from "@alchemy/shared/unresponsive";

/**
 * Settings > Notifications: "When the server stops answering" (hung server
 * detection). The control plane stores the choice and the server's agent
 * runs the checks; this file only holds the copy.
 */

export interface UnresponsiveOption {
	hint: string;
	label: string;
	value: UnresponsiveAction;
}

/** Restarts in a row the agent allows within 10 minutes (`MAX_CRASH_RESTARTS` in apps/agent). */
const RESTARTS_BEFORE_GIVING_UP = 3;

export const UNRESPONSIVE_OPTIONS: readonly UnresponsiveOption[] = [
	{
		hint: "Show it under Crashes and send a crash notification.",
		label: "Tell me",
		value: "notify",
	},
	{
		hint: `Also restart the server. After ${RESTARTS_BEFORE_GIVING_UP} restarts within 10 minutes it stops trying, the same as after crashes.`,
		label: "Tell me and restart it",
		value: "restart",
	},
	{
		hint: "Don't check whether the server still answers.",
		label: "Do nothing",
		value: "off",
	},
];

export function unresponsiveOption(
	action: UnresponsiveAction
): UnresponsiveOption {
	return (
		UNRESPONSIVE_OPTIONS.find((option) => option.value === action) ??
		(UNRESPONSIVE_OPTIONS[0] as UnresponsiveOption)
	);
}

function duration(seconds: number): string {
	if (seconds < 60) {
		return `${seconds} seconds`;
	}
	const minutes = Math.round(seconds / 60);
	return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/** How the check works, from the numbers the control plane uses. */
export function unresponsiveExplainer(
	settings: Pick<
		UnresponsiveSettingsDto,
		"failedChecks" | "startupGraceSeconds" | "windowSeconds"
	>
): string {
	return `We ask the game for its player list every ${duration(PLAYERS_POLL_INTERVAL_MS / 1000)}. If it misses ${settings.failedChecks} answers in a row over at least ${duration(settings.windowSeconds)}, it counts as not responding. There are no checks in the first ${duration(settings.startupGraceSeconds)} after a start, during a backup or while the server is asleep. Games without a player list are not checked.`;
}

/** Shown while the server's agent cannot run the checks yet; null when it can. */
export function unresponsiveAgentNote(
	settings: Pick<UnresponsiveSettingsDto, "agentSupported">
): string | null {
	return settings.agentSupported
		? null
		: "This starts working after the software that manages your server is updated. The update is offered at the top of Settings.";
}
