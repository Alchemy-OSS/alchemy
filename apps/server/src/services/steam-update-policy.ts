import type { SteamUpdatePolicySettings } from "@alchemy/shared/steam-updates";

/**
 * #93: what to do now about a detected game update on a running server,
 * as a pure function of the owner's policy, the players and the clock, so
 * the watcher only carries the result out.
 */

const MINUTE_MS = 60_000;

export interface SteamPolicyInput {
	/** The game shows chat lines (`say`); otherwise no warnings are sent. */
	canWarn: boolean;
	detectedAt: Date;
	/**
	 * A map change was seen since the update was found. Alchemy does not
	 * track the map yet, so the watcher passes false and `map_change`
	 * behaves like `when_empty` (the next map change is not knowable).
	 */
	mapChanged: boolean;
	now: Date;
	/** Human players online (bots excluded by the agent); null when unknown. */
	playersOnline: number | null;
	/** The stored deadline, so a restarted API keeps the same plan. */
	scheduledFor: Date | null;
	settings: Pick<
		SteamUpdatePolicySettings,
		"maxDelayMinutes" | "policy" | "warnAtMinutes"
	>;
	/** Warning minutes already sent for this update. */
	warned: readonly number[];
}

export type SteamPolicyAction =
	/** Manual policy: the update is shown, nothing else happens. */
	| { type: "none" }
	/** Not yet; `scheduledFor` is the deadline to store (null: none). */
	| { scheduledFor: Date | null; type: "wait" }
	/**
	 * Send the warning for `minutes` (the rounded-up time left); `marks`
	 * are every warning now due, stored as sent so a late check does not
	 * send each of them. `last`: no later warning comes.
	 */
	| {
			last: boolean;
			marks: number[];
			minutes: number;
			scheduledFor: Date;
			type: "warn";
	  }
	/** Update now (restart with the update). */
	| { reason: "deadline" | "empty" | "map_change"; type: "update" };

/** The deadline of a policy with one, or null (wait for empty / map). */
function deadlineFor(input: SteamPolicyInput): Date | null {
	if (input.scheduledFor) {
		return input.scheduledFor;
	}
	const { settings } = input;
	if (settings.policy === "immediate") {
		// Warn from the largest warning on; without warnings, update at once.
		const lead = input.canWarn ? (settings.warnAtMinutes[0] ?? 0) : 0;
		return new Date(input.now.getTime() + lead * MINUTE_MS);
	}
	if (settings.policy === "empty_or_delay") {
		return new Date(
			input.detectedAt.getTime() + settings.maxDelayMinutes * MINUTE_MS
		);
	}
	return null;
}

/** Decide what to do now about a detected update. */
export function decideSteamUpdate(input: SteamPolicyInput): SteamPolicyAction {
	const { policy } = input.settings;
	if (policy === "manual") {
		return { type: "none" };
	}
	if (input.playersOnline === 0) {
		return { reason: "empty", type: "update" };
	}
	if (policy === "map_change" && input.mapChanged) {
		return { reason: "map_change", type: "update" };
	}
	const deadline = deadlineFor(input);
	if (!deadline) {
		return { scheduledFor: null, type: "wait" };
	}
	const leftMs = deadline.getTime() - input.now.getTime();
	if (leftMs <= 0) {
		return { reason: "deadline", type: "update" };
	}
	if (!input.canWarn) {
		return { scheduledFor: deadline, type: "wait" };
	}
	const sent = new Set(input.warned);
	const due = input.settings.warnAtMinutes.filter(
		(minutes) => !sent.has(minutes) && leftMs <= minutes * MINUTE_MS
	);
	if (due.length === 0) {
		return { scheduledFor: deadline, type: "wait" };
	}
	const smallestDue = Math.min(...due);
	const later = input.settings.warnAtMinutes.some(
		(minutes) => minutes < smallestDue && !sent.has(minutes)
	);
	return {
		last: !later,
		marks: due,
		minutes: Math.max(1, Math.ceil(leftMs / MINUTE_MS)),
		scheduledFor: deadline,
		type: "warn",
	};
}
