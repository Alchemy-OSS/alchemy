import {
	CRASH_WINDOW_TEXT,
	MAX_CRASH_RESTARTS,
} from "@alchemy/shared/crash-loop";
import { PLAYERS_POLL_INTERVAL_MS } from "@alchemy/shared/protocol";
import {
	durationText,
	UNRESPONSIVE_ACTION_LABELS,
	type UnresponsiveAction,
	type UnresponsiveSettingsDto,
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

export const UNRESPONSIVE_OPTIONS: readonly UnresponsiveOption[] = [
	{
		hint: "Show it under Crashes and send a crash notification.",
		label: UNRESPONSIVE_ACTION_LABELS.notify,
		value: "notify",
	},
	{
		hint: `Also restart the server. After ${MAX_CRASH_RESTARTS} restarts within ${CRASH_WINDOW_TEXT} it stops trying, the same as after crashes.`,
		label: UNRESPONSIVE_ACTION_LABELS.restart,
		value: "restart",
	},
	{
		hint: "Don't check whether the server still answers.",
		label: UNRESPONSIVE_ACTION_LABELS.off,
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

const duration = (seconds: number) => durationText(seconds * 1000);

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
