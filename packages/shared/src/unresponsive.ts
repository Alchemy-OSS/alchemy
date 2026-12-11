import { z } from "zod";

import { CRASH_WINDOW_TEXT, MAX_CRASH_RESTARTS } from "./crash-loop";
import type { CrashSignature } from "./crashes";

/**
 * Hung server detection (parity gap 11, agent feature "hung-detect").
 *
 * The agent already asks the game for its player list every
 * `PLAYERS_POLL_INTERVAL_MS` (RCON or console `list` for Minecraft, A2S plus
 * console `status` for Source games, A2S alone for Rust, Valheim and
 * Project Zomboid, see `@alchemy/shared/players`). Those
 * answers come from the game's main loop, so a game that stops answering
 * them while its process still runs is hung. The agent counts a check as
 * failed when a player poll of a running game gets no answer, but only
 * after the game answered at least once in the current run (games without
 * a player list are never judged) and after
 * {@link UNRESPONSIVE_STARTUP_GRACE_MS}. After `failedChecks` failed checks
 * in a row spanning at least `windowMs`, it reports an `unresponsive`
 * event and, when the server's setting says so, restarts the game. Those
 * restarts count toward the same crash-loop limit as crash restarts.
 * No check counts while the game installs, starts, stops, while a backup
 * runs or while the host shuts down (sleep).
 *
 * The control plane stores a crash incident with the
 * {@link NOT_RESPONDING_SIGNATURE} and notifies like a crash
 * (`server.crashed`).
 *
 *   GET /api/servers/:id/unresponsive -> UnresponsiveSettingsDto              [settings]
 *   PUT /api/servers/:id/unresponsive UnresponsiveSettingsInput -> UnresponsiveSettingsDto [settings]
 */

/** What to do when a server stops answering. */
export const UNRESPONSIVE_ACTIONS = ["off", "notify", "restart"] as const;
export const UnresponsiveActionSchema = z.enum(UNRESPONSIVE_ACTIONS);
export type UnresponsiveAction = z.infer<typeof UnresponsiveActionSchema>;

/** The name of each choice, in the panel and in the activity log. */
export const UNRESPONSIVE_ACTION_LABELS: Readonly<
	Record<UnresponsiveAction, string>
> = {
	notify: "Tell me",
	off: "Do nothing",
	restart: "Tell me and restart it",
};
/** Servers without a stored setting notify only. */
export const DEFAULT_UNRESPONSIVE_ACTION: UnresponsiveAction = "notify";

/** Failed checks in a row before the server counts as not responding. */
export const UNRESPONSIVE_FAILED_CHECKS = 5;
/** The failed checks must span at least this long. */
export const UNRESPONSIVE_WINDOW_MS = 2 * 60_000;
/** No check counts this long after the game reached `running`. */
export const UNRESPONSIVE_STARTUP_GRACE_MS = 5 * 60_000;
/** How often the agent looks at the newest player poll. */
export const UNRESPONSIVE_CHECK_INTERVAL_MS = 10_000;

/**
 * `GameRuntimeConfig.unresponsive`: sent only when the setting is not
 * `off` (absent = no detection). Older agents drop the field.
 */
export const UnresponsiveRuntimeSchema = z.object({
	action: z.enum(["notify", "restart"]),
	failedChecks: z
		.number()
		.int()
		.min(2)
		.max(60)
		.default(UNRESPONSIVE_FAILED_CHECKS),
	windowMs: z
		.number()
		.int()
		.min(30_000)
		.max(60 * 60_000)
		.default(UNRESPONSIVE_WINDOW_MS),
});
export type UnresponsiveRuntime = z.infer<typeof UnresponsiveRuntimeSchema>;

/** What the agent did when it found the server not responding. */
export const UnresponsiveOutcomeSchema = z.enum([
	/** Setting "notify": nothing else. */
	"notified",
	/** Setting "restart": the game is being restarted. */
	"restarting",
	/** Setting "restart", but the crash-loop limit was reached: not restarted. */
	"restart_limit",
]);
export type UnresponsiveOutcome = z.infer<typeof UnresponsiveOutcomeSchema>;

/**
 * `unresponsive` agent event (feature "hung-detect"). Only sent while the
 * runtime config carries `unresponsive`, which only control planes that
 * understand the event send.
 */
export const UnresponsiveEventSchema = z.object({
	event: z.literal("unresponsive"),
	/** Failed checks in a row so far. */
	failedChecks: z.number().int().min(0),
	/** Set on `detected`. */
	outcome: UnresponsiveOutcomeSchema.optional(),
	/** `detected`: the server stopped answering; `recovered`: it answers again. */
	phase: z.enum(["detected", "recovered"]),
	/** Milliseconds since the first failed check. */
	unansweredMs: z.number().int().min(0),
});
export type UnresponsiveEvent = z.infer<typeof UnresponsiveEventSchema>;

/** GET / PUT /api/servers/:id/unresponsive answer. */
export const UnresponsiveSettingsDtoSchema = z.object({
	action: UnresponsiveActionSchema,
	/**
	 * The server's agent checks for a hung game (feature "hung-detect").
	 * False until the agent is updated, or before it first connected.
	 */
	agentSupported: z.boolean(),
	failedChecks: z.number().int(),
	startupGraceSeconds: z.number().int(),
	windowSeconds: z.number().int(),
});
export type UnresponsiveSettingsDto = z.infer<
	typeof UnresponsiveSettingsDtoSchema
>;

export const UnresponsiveSettingsInputSchema = z.object({
	action: UnresponsiveActionSchema,
});
export type UnresponsiveSettingsInput = z.infer<
	typeof UnresponsiveSettingsInputSchema
>;

/** The stored setting, or the default for servers that never chose. */
export function unresponsiveAction(
	stored: { action?: string | null } | null | undefined
): UnresponsiveAction {
	const parsed = UnresponsiveActionSchema.safeParse(stored?.action);
	return parsed.success ? parsed.data : DEFAULT_UNRESPONSIVE_ACTION;
}

/** The runtime config field for an action (undefined for `off`). */
export function unresponsiveRuntime(
	action: UnresponsiveAction
): UnresponsiveRuntime | undefined {
	if (action === "off") {
		return;
	}
	return {
		action,
		failedChecks: UNRESPONSIVE_FAILED_CHECKS,
		windowMs: UNRESPONSIVE_WINDOW_MS,
	};
}

/** Matches nothing: the signature is set by the control plane, never by console lines. */
const NEVER = /(?!)/;

/**
 * Crash signature of a "Not responding" incident. Not part of
 * `CRASH_SIGNATURES` (console lines never match it); `getCrashSignature`
 * resolves it so incidents and notifications show its title and advice.
 */
export const NOT_RESPONDING_SIGNATURE: CrashSignature = {
	action: "settings",
	advice:
		"The game was running but stopped answering. A plugin or mod stuck in a loop, a very large world task or too little memory can cause this. Check the console for the last lines before it stopped, and turn on automatic restarts in Settings if it happens again.",
	games: "*",
	id: "not-responding",
	pattern: NEVER,
	title: "Not responding",
};

/**
 * A span in words for the messages and the panel: seconds below two
 * minutes ("90 seconds"), whole minutes from there ("3 minutes").
 */
export function durationText(ms: number): string {
	const seconds = Math.max(1, Math.round(ms / 1000));
	if (seconds < 120) {
		return seconds === 1 ? "1 second" : `${seconds} seconds`;
	}
	return `${Math.round(seconds / 60)} minutes`;
}

/** Activity and notification text of a `detected` event. */
export function unresponsiveMessage(
	event: Pick<UnresponsiveEvent, "outcome" | "unansweredMs">
): string {
	const lead = `The server is running but stopped answering for ${durationText(event.unansweredMs)}`;
	switch (event.outcome) {
		case "restarting":
			return `${lead}. It is being restarted.`;
		case "restart_limit":
			return `${lead}. It was not restarted because it already restarted ${MAX_CRASH_RESTARTS} times in the last ${CRASH_WINDOW_TEXT}. Check the console, then restart it.`;
		default:
			return `${lead}. Restart it if players cannot join.`;
	}
}
