import type { GameServerDto } from "@alchemy/shared/api";
import {
	STEAM_UPDATE_POLICIES,
	type SteamUpdateNowResponse,
	type SteamUpdatesDto,
	type UpdateSteamSettingsInput,
} from "@alchemy/shared/steam-updates";

import { queryKeys } from "@/lib/query-keys";

/**
 * Copy and small rules of the "Game updates" card (parity gap 23). Plain
 * words for people who are not technical: "sleep", "asleep", no SteamCMD.
 */

export const steamUpdatesKey = (id: string) =>
	[...queryKeys.server(id), "steam-updates"] as const;

/** Asleep or falling asleep: an update waits for the next wake. */
export function serverAsleep(server: Pick<GameServerDto, "status">): boolean {
	return server.status === "hibernated" || server.status === "hibernating";
}

/** One sentence on when the game updates today. */
export function updateScheduleText(dto: SteamUpdatesDto): string {
	if (!dto.settings.autoUpdate) {
		return "Automatic updates are off. The game only updates when you press Update now.";
	}
	if (dto.autoUpdateSwitch) {
		return "The game checks for an update every time the server starts or wakes.";
	}
	return "The game checks for an update every time the server starts or wakes. Its server software cannot turn this off.";
}

/** What "Update now" does for this game's files. */
export function fileCheckText(dto: SteamUpdatesDto): string {
	switch (dto.validate) {
		case "once":
			return "Update now also checks every game file and repairs broken ones, which makes that start slower.";
		case "always":
			return "Every update also checks the game files and repairs broken ones.";
		default:
			return "Update now downloads the newest version. This game's server software cannot check the files.";
	}
}

/** Toast after "Update now". */
export function updateNowMessage(
	result: SteamUpdateNowResponse,
	asleep: boolean
): string {
	if (result.restarting) {
		return "Restarting to update the game. Players are disconnected for a moment.";
	}
	if (asleep) {
		return "The game updates the next time the server wakes.";
	}
	return "The game updates the next time it starts.";
}

/** Text shown while an update waits for the next start. */
export function pendingText(asleep: boolean): string {
	return asleep
		? "An update is waiting. It runs when the server wakes."
		: "An update is waiting. It runs when the game starts.";
}

/** The branch value to save for a switch branch (empty: the normal version). */
export function switchBranchValue(
	beta: Extract<SteamUpdatesDto["beta"], { kind: "switch" }>,
	on: boolean
): string {
	return on ? beta.branch : "";
}

/** Whether the typed branch differs from the saved one (spaces ignored). */
export function branchChanged(saved: string, typed: string): boolean {
	return saved.trim() !== typed.trim();
}

// ---- Update policy and in-game warnings (#93) -------------------------------

/** One of the owner's update policies (`STEAM_UPDATE_POLICIES`). */
export type SteamUpdatePolicy = SteamUpdatesDto["settings"]["policy"];
/** What Alchemy knows about the installed and the newest game version. */
export type SteamUpdateDetection = SteamUpdatesDto["detection"];
/** The policy part of a settings change. */
export type SteamPolicyPatch = Pick<
	UpdateSteamSettingsInput,
	| "backInMinutes"
	| "maxDelayMinutes"
	| "policy"
	| "warnAtMinutes"
	| "warnMessage"
>;

export const WARN_MINUTES_MIN = 1;
export const WARN_MINUTES_MAX = 60;
export const MAX_WARNINGS = 6;
export const MAX_DELAY_MINUTES = 240;
export const MAX_BACK_IN_MINUTES = 60;
export const MAX_WARN_MESSAGE = 200;

const LIST_SEPARATOR = /[\s,;]+/;
const WHOLE_NUMBER = /^\d+$/;

interface PolicyCopy {
	hint: string;
	label: string;
}

/** Labels and hints of the policies. */
const POLICY_COPY: Record<SteamUpdatePolicy, PolicyCopy> = {
	empty_or_delay: {
		hint: "Updates as soon as nobody is online. If people are still playing when the time is up, they see the warnings and the server updates anyway.",
		label: "When empty, or after a set time at the latest",
	},
	immediate: {
		hint: "Players see the warnings, then the server restarts and updates, even when people are playing.",
		label: "Immediately (warn, then update)",
	},
	manual: {
		hint: "Alchemy tells you when a new version is out and waits for you to press Update now.",
		label: "Manual only (you press Update now)",
	},
	map_change: {
		hint: "For now this waits until the server is empty: Alchemy does not track maps yet. Players see the warnings first.",
		label: "At the next map change",
	},
	when_empty: {
		hint: "Waits until nobody is online. On a busy server that can take a while, and new players can't join until it updates.",
		label: "When the server is empty",
	},
};

/** The policies in the order the picker shows them. */
export const POLICY_OPTIONS: readonly SteamUpdatePolicy[] =
	STEAM_UPDATE_POLICIES;

/** The picker label; the delay policy names its minutes when they are known. */
export function policyLabel(
	policy: SteamUpdatePolicy,
	delayMinutes: number | null = null
): string {
	if (policy === "empty_or_delay" && delayMinutes !== null) {
		return `When empty, or after ${delayMinutes} min at the latest`;
	}
	return POLICY_COPY[policy].label;
}

export function policyHint(policy: SteamUpdatePolicy): string {
	return POLICY_COPY[policy].hint;
}

/** Whether players get warnings before the restart under this policy. */
export function policyWarns(policy: SteamUpdatePolicy): boolean {
	return policy !== "manual";
}

const CLOCK = new Intl.DateTimeFormat("en", {
	hour: "2-digit",
	hourCycle: "h23",
	minute: "2-digit",
});
const DAY_TIME = new Intl.DateTimeFormat("en", {
	dateStyle: "medium",
	timeStyle: "short",
});
const MINUTE_MS = 60_000;
const SAME_DAY_MS = 20 * 60 * MINUTE_MS;

/** "14:05" within the day, "Jan 5, 2026, 9:00 AM" further away. */
export function whenText(iso: string, now = Date.now()): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return "an unknown time";
	}
	return Math.abs(now - date.getTime()) < SAME_DAY_MS
		? CLOCK.format(date)
		: DAY_TIME.format(date);
}

/** "just now", "3 min ago", "2 h ago", "4 days ago". */
export function checkedAgo(iso: string, now = Date.now()): string {
	const time = new Date(iso).getTime();
	if (Number.isNaN(time)) {
		return "a while ago";
	}
	const minutes = Math.floor(Math.max(0, now - time) / MINUTE_MS);
	if (minutes < 1) {
		return "just now";
	}
	if (minutes < 60) {
		return `${minutes} min ago`;
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		return `${hours} h ago`;
	}
	const days = Math.floor(hours / 24);
	return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** ": 1.2 → 1.3", or what is known when Steam did not name the new build. */
function versionStep(detection: SteamUpdateDetection): string {
	const { installedVersion, latestVersion } = detection;
	if (installedVersion && latestVersion) {
		return `: ${installedVersion} → ${latestVersion}`;
	}
	return installedVersion ? ` (installed: ${installedVersion})` : "";
}

/** The status line of the card, null when the game has no update check. */
export function detectionStatusText(
	detection: SteamUpdateDetection,
	now = Date.now()
): string | null {
	if (!detection.supported) {
		return null;
	}
	if (detection.updateAvailable && detection.scheduledFor) {
		return `Update scheduled for ${whenText(detection.scheduledFor, now)}`;
	}
	if (detection.updateAvailable) {
		const found = detection.detectedAt
			? `, found at ${whenText(detection.detectedAt, now)}`
			: "";
		return `Update available${versionStep(detection)}${found}`;
	}
	if (!detection.lastCheckedAt) {
		return "Not checked yet";
	}
	const checked = `checked ${checkedAgo(detection.lastCheckedAt, now)}`;
	return detection.installedVersion
		? `Up to date (version ${detection.installedVersion}, ${checked})`
		: `Up to date (${checked})`;
}

export type WarnMinutesResult =
	| { error: string; ok: false }
	| { minutes: number[]; ok: true };

/**
 * Reads "10, 5, 1" (commas or spaces) into minutes before the restart,
 * largest first, without repeats. Empty means no warnings.
 */
export function parseWarnMinutes(text: string): WarnMinutesResult {
	const minutes: number[] = [];
	for (const part of text.split(LIST_SEPARATOR).filter(Boolean)) {
		if (!WHOLE_NUMBER.test(part)) {
			return {
				error: `"${part}" is not a whole number of minutes.`,
				ok: false,
			};
		}
		const value = Number(part);
		if (value < WARN_MINUTES_MIN || value > WARN_MINUTES_MAX) {
			return {
				error: `Each warning must be ${WARN_MINUTES_MIN} to ${WARN_MINUTES_MAX} minutes before the restart.`,
				ok: false,
			};
		}
		if (!minutes.includes(value)) {
			minutes.push(value);
		}
	}
	if (minutes.length > MAX_WARNINGS) {
		return { error: `At most ${MAX_WARNINGS} warnings.`, ok: false };
	}
	return { minutes: minutes.sort((a, b) => b - a), ok: true };
}

export function formatWarnMinutes(minutes: readonly number[]): string {
	return minutes.join(", ");
}

/**
 * No `"`, `;` or control characters: the server sends the warning as a game
 * console line (`say "…"`), where those could end the command. Same rule as
 * the API's warning message check.
 */
export function consoleSafe(text: string): boolean {
	for (const char of text) {
		const code = char.charCodeAt(0);
		if (code < 32 || code === 127 || char === '"' || char === ";") {
			return false;
		}
	}
	return true;
}

/** A whole number in min..max, or null for anything else. */
export function parseMinutes(
	text: string,
	min: number,
	max: number
): number | null {
	const trimmed = text.trim();
	if (!WHOLE_NUMBER.test(trimmed)) {
		return null;
	}
	const value = Number(trimmed);
	return value >= min && value <= max ? value : null;
}

/**
 * The warnings as players read them, largest first; the last one ends with
 * the "back in" line, as the server sends it.
 */
export function warnPreview(
	message: string,
	warnAt: readonly number[],
	backInMinutes: number | null
): { minutes: number; text: string }[] {
	return warnAt.map((minutes, index) => {
		const text = message.replaceAll("{minutes}", String(minutes));
		const last = index === warnAt.length - 1 && backInMinutes !== null;
		return {
			minutes,
			text: last ? `${text} Back in about ${backInMinutes} min.` : text,
		};
	});
}

/** What the owner types in the policy form, all as text. */
export interface PolicyDraft {
	backIn: string;
	delay: string;
	message: string;
	policy: SteamUpdatePolicy;
	warnAt: string;
}

export function policyDraft(
	settings: SteamUpdatesDto["settings"]
): PolicyDraft {
	return {
		backIn:
			settings.backInMinutes === null ? "" : String(settings.backInMinutes),
		delay: String(settings.maxDelayMinutes),
		message: settings.warnMessage,
		policy: settings.policy,
		warnAt: formatWarnMinutes(settings.warnAtMinutes),
	};
}

export type PolicyField = "backIn" | "delay" | "message" | "warnAt";

export interface PolicyCheck {
	errors: Partial<Record<PolicyField, string>>;
	/** Only the fields that changed; empty when nothing did. */
	patch: SteamPolicyPatch;
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

function checkWarnings(
	draft: PolicyDraft,
	saved: SteamUpdatesDto["settings"],
	result: PolicyCheck
): void {
	const warnAt = parseWarnMinutes(draft.warnAt);
	if (warnAt.ok) {
		if (!sameList(warnAt.minutes, saved.warnAtMinutes)) {
			result.patch.warnAtMinutes = warnAt.minutes;
		}
	} else {
		result.errors.warnAt = warnAt.error;
	}
	const message = draft.message.trim();
	if (message === "") {
		result.errors.message = "Type the message players see.";
	} else if (message.length > MAX_WARN_MESSAGE) {
		result.errors.message = `At most ${MAX_WARN_MESSAGE} characters.`;
	} else if (!consoleSafe(message)) {
		result.errors.message = 'Use one line without " or ;';
	} else if (message !== saved.warnMessage) {
		result.patch.warnMessage = message;
	}
	if (draft.backIn.trim() === "") {
		if (saved.backInMinutes !== null) {
			result.patch.backInMinutes = null;
		}
		return;
	}
	const backIn = parseMinutes(draft.backIn, 1, MAX_BACK_IN_MINUTES);
	if (backIn === null) {
		result.errors.backIn = `1 to ${MAX_BACK_IN_MINUTES} minutes, or empty.`;
	} else if (backIn !== saved.backInMinutes) {
		result.patch.backInMinutes = backIn;
	}
}

/**
 * Checks the form against the saved settings. Fields hidden for the chosen
 * policy (the delay, or the warnings under Manual) are neither checked nor
 * sent, so they keep their saved values.
 */
export function checkPolicyDraft(
	draft: PolicyDraft,
	saved: SteamUpdatesDto["settings"]
): PolicyCheck {
	const result: PolicyCheck = { errors: {}, patch: {} };
	if (draft.policy !== saved.policy) {
		result.patch.policy = draft.policy;
	}
	if (draft.policy === "empty_or_delay") {
		const delay = parseMinutes(draft.delay, 1, MAX_DELAY_MINUTES);
		if (delay === null) {
			result.errors.delay = `1 to ${MAX_DELAY_MINUTES} minutes.`;
		} else if (delay !== saved.maxDelayMinutes) {
			result.patch.maxDelayMinutes = delay;
		}
	}
	if (policyWarns(draft.policy)) {
		checkWarnings(draft, saved, result);
	}
	return result;
}
