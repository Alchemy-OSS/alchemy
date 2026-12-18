import { z } from "zod";

import {
	type SteamUpdateProfile,
	steamUpdateProfile,
} from "./steam-update-profiles";

/**
 * Steam game updates (parity gap 23): "Update now", an "Auto update on
 * start" switch and a beta branch, for games whose image downloads the game
 * with SteamCMD when the container starts.
 *
 * Nothing here runs SteamCMD. Every control maps to environment variables
 * the game's image already reads, so the control plane adds them to the
 * runtime config ({@link steamUpdateEnv}) and the agent recreates the
 * container on the next start because its env changed. What each image can
 * do was read from its own entry script, Dockerfile and README (see
 * findings/steam-updates.md); an image without a variable for a control
 * does not get that control.
 *
 * A game takes part by having a row in {@link STEAM_UPDATE_PROFILES}, keyed
 * by game id, so a game added later only needs a row. Rows for games that
 * are not in the catalog yet are ignored.
 */
// biome-ignore lint/performance/noBarrelFile: the profile table moved to `steam-update-profiles.ts` (line rule); its importers keep this path.
export {
	STEAM_UPDATE_PROFILES,
	type SteamBetaControl,
	type SteamEnvSwitch,
	type SteamUpdateProfile,
	steamUpdateProfile,
	supportsSteamUpdates,
} from "./steam-update-profiles";

/**
 * A Steam branch name. Letters, digits, `_`, `.` and `-` only, because the
 * CS2 image puts it into a shell line (`eval`). Branches with a password
 * are not supported (the password would be a secret).
 */
export const SteamBranchSchema = z
	.string()
	.trim()
	.max(64)
	.regex(/^(?:[A-Za-z0-9][A-Za-z0-9_.-]*)?$/, {
		message: "Use only letters, digits, _ . and -",
	});

// ---- #93: detection and update policies -----------------------------------

/**
 * When a detected game update is applied to a running server:
 * - `immediate`: warn on the warning schedule, then update;
 * - `when_empty`: as soon as no player is online;
 * - `map_change`: at the next map change (empty until maps are tracked);
 * - `empty_or_delay`: when empty, or after `maxDelayMinutes` at the latest;
 * - `manual`: only show it; the owner uses "Update now".
 */
export const STEAM_UPDATE_POLICIES = [
	"immediate",
	"when_empty",
	"map_change",
	"empty_or_delay",
	"manual",
] as const;
export const SteamUpdatePolicySchema = z.enum(STEAM_UPDATE_POLICIES);
export type SteamUpdatePolicy = z.infer<typeof SteamUpdatePolicySchema>;

export const DEFAULT_STEAM_UPDATE_POLICY: SteamUpdatePolicy = "empty_or_delay";
export const DEFAULT_MAX_DELAY_MINUTES = 15;
export const DEFAULT_WARN_AT_MINUTES: readonly number[] = [10, 5, 1];
export const DEFAULT_WARN_MESSAGE =
	"Server restarts for a game update in {minutes} min.";
export const WARN_MESSAGE_MAX_CHARS = 200;
export const MAX_WARNINGS = 6;

export const MaxDelayMinutesSchema = z.number().int().min(1).max(240);
export const WarnAtMinutesSchema = z
	.array(z.number().int().min(1).max(60))
	.max(MAX_WARNINGS);
/**
 * Warning text. No `"`, `;` or control characters: it goes into a game
 * console line (`say "<text>"`), where those could end the command.
 */
export const WarnMessageSchema = z
	.string()
	.trim()
	.max(WARN_MESSAGE_MAX_CHARS)
	.refine((text) => consoleSafe(text), {
		message: 'Use one line without " or ;',
	});

/** No `"`, `;` or control characters (they could end a console command). */
export function consoleSafe(text: string): boolean {
	for (const char of text) {
		const code = char.charCodeAt(0);
		if (code < 32 || code === 127 || char === '"' || char === ";") {
			return false;
		}
	}
	return true;
}
export const BackInMinutesSchema = z.number().int().min(1).max(60).nullable();

/** A game update found for the installed build (server-written). */
export interface SteamUpdateDetected {
	detectedAt: Date | string;
	installedVersion: string | null;
	/** The build Steam wants; "" when only the server's console said so. */
	latestVersion: string;
}

/** Settings stored on the server (`GameServer.steamUpdates`). */
export interface SteamUpdateSettings {
	/** False skips the update on start (only for images that can). Unset = on. */
	autoUpdate?: boolean;
	/** #93: added to the last warning ("Back in about N min."); null = off. */
	backInMinutes?: number | null;
	/** Beta branch; empty or unset = the public branch. */
	branch?: string;
	/** #93 (server-written): the update waiting to be applied. */
	detected?: SteamUpdateDetected | null;
	/** #93 (server-written): the build read from steam.inf at the last check. */
	installedVersion?: string | null;
	/** #93 (server-written): the last automatic update start (loop guard). */
	lastAutoUpdate?: { at: Date | string; latestVersion: string } | null;
	/** #93 (server-written): the last Steam check of this server's build. */
	lastCheckedAt?: Date | string | null;
	/** #93: minutes `empty_or_delay` waits at most. Unset = 15. */
	maxDelayMinutes?: number;
	/** #93: unset = {@link DEFAULT_STEAM_UPDATE_POLICY}. */
	policy?: SteamUpdatePolicy;
	/** #93 (server-written): when the planned update restarts the game. */
	scheduledFor?: Date | string | null;
	/** Set by "Update now", cleared once a start with the update finished. */
	updateRequestedAt?: Date | string | null;
	/** #93: minutes before the restart to warn players. Unset = [10, 5, 1]. */
	warnAtMinutes?: number[];
	/** #93 (server-written): warnings (minutes) already sent for `detected`. */
	warned?: number[];
	/** #93: warning text with a `{minutes}` placeholder. */
	warnMessage?: string;
}

/** The owner's update policy settings with defaults filled in. */
export interface SteamUpdatePolicySettings {
	backInMinutes: number | null;
	maxDelayMinutes: number;
	policy: SteamUpdatePolicy;
	/** Distinct, largest first. */
	warnAtMinutes: number[];
	warnMessage: string;
}

/** Distinct warning minutes, largest first. */
export function normalizeWarnAt(minutes: readonly number[]): number[] {
	return [...new Set(minutes)].sort((a, b) => b - a);
}

/** The policy settings of a server, defaults for anything unset or invalid. */
export function steamPolicySettings(
	settings: SteamUpdateSettings | null | undefined
): SteamUpdatePolicySettings {
	const policy = SteamUpdatePolicySchema.safeParse(settings?.policy);
	const delay = MaxDelayMinutesSchema.safeParse(settings?.maxDelayMinutes);
	const warnAt = WarnAtMinutesSchema.safeParse(settings?.warnAtMinutes);
	const message = WarnMessageSchema.safeParse(settings?.warnMessage);
	const backIn = BackInMinutesSchema.safeParse(settings?.backInMinutes);
	return {
		backInMinutes: backIn.success ? backIn.data : null,
		maxDelayMinutes: delay.success ? delay.data : DEFAULT_MAX_DELAY_MINUTES,
		policy: policy.success ? policy.data : DEFAULT_STEAM_UPDATE_POLICY,
		warnAtMinutes: normalizeWarnAt(
			warnAt.success ? warnAt.data : DEFAULT_WARN_AT_MINUTES
		),
		warnMessage:
			message.success && message.data !== ""
				? message.data
				: DEFAULT_WARN_MESSAGE,
	};
}

/** Whether the game's new builds are detected (Steam check or console signal). */
export function steamDetectionSupported(profile: SteamUpdateProfile): boolean {
	return Boolean(profile.versionCheck || profile.masterRestartLine);
}

/**
 * The warning players see `minutes` before the restart; `last` adds the
 * "back in" line when the owner set one.
 */
export function steamWarningText(
	settings: Pick<SteamUpdatePolicySettings, "backInMinutes" | "warnMessage">,
	minutes: number,
	last: boolean
): string {
	const text = settings.warnMessage.replaceAll("{minutes}", String(minutes));
	return last && settings.backInMinutes !== null
		? `${text} Back in about ${settings.backInMinutes} min.`
		: text;
}

/** The branch name actually used: empty for the public branch. */
export function effectiveBranch(
	profile: SteamUpdateProfile,
	branch: string | undefined
): string {
	const value = (branch ?? "").trim();
	if (!(profile.beta && value)) {
		return "";
	}
	if (profile.beta.kind === "switch") {
		return value === profile.beta.branch ? value : "";
	}
	return value === profile.beta.publicName ? "" : value;
}

/** Whether an update was requested and has not run yet. */
export function steamUpdatePending(
	settings: SteamUpdateSettings | null | undefined
): boolean {
	return Boolean(settings?.updateRequestedAt);
}

/**
 * Env variables to add on top of the game's env for these settings. Only
 * values that differ from what the image does by default are returned, so
 * a server that never used these controls keeps its env (and its container).
 */
export function steamUpdateEnv(
	gameId: string,
	settings: SteamUpdateSettings | null | undefined
): Record<string, string> {
	const profile = steamUpdateProfile(gameId);
	if (!(profile && settings)) {
		return {};
	}
	const env: Record<string, string> = {};
	const pending = steamUpdatePending(settings);
	if (profile.autoUpdate && settings.autoUpdate === false && !pending) {
		env[profile.autoUpdate.env] = profile.autoUpdate.off;
	}
	if (profile.validateEnv && profile.validate === "once" && pending) {
		env[profile.validateEnv.env] = profile.validateEnv.on;
	}
	const branch = effectiveBranch(profile, settings.branch);
	if (profile.beta && branch) {
		env[profile.beta.env] =
			profile.beta.kind === "switch"
				? profile.beta.on
				: `${profile.beta.prefix ?? ""}${branch}`;
	}
	return env;
}

// ---- API -------------------------------------------------------------------

export const SteamBetaCapabilitySchema = z.discriminatedUnion("kind", [
	/** Free branch name; `publicName` is the default branch. */
	z.object({ kind: z.literal("name"), publicName: z.string() }),
	/** One fixed branch that can be switched on. */
	z.object({ branch: z.string(), kind: z.literal("switch") }),
]);
export type SteamBetaCapability = z.infer<typeof SteamBetaCapabilitySchema>;

export const SteamUpdatesDtoSchema = z.object({
	/** Whether the owner may turn the update on start off. */
	autoUpdateSwitch: z.boolean(),
	/** The branch control, null when the image has none. */
	beta: SteamBetaCapabilitySchema.nullable(),
	/** #93: new builds found by Alchemy and the update planned for them. */
	detection: z.object({
		/** When the update was found (ISO); null when none is waiting. */
		detectedAt: z.string().nullable(),
		/** The build read from the server's steam.inf; null when unknown. */
		installedVersion: z.string().nullable(),
		/** Last Steam check of this server's build (ISO). */
		lastCheckedAt: z.string().nullable(),
		/** The build Steam wants; null when unknown. */
		latestVersion: z.string().nullable(),
		/** When the planned update restarts the game (ISO); null when not planned. */
		scheduledFor: z.string().nullable(),
		/** Whether Alchemy detects new builds of this game. */
		supported: z.boolean(),
		/** A newer build was found and is not installed yet. */
		updateAvailable: z.boolean(),
	}),
	settings: z.object({
		/** True: the game updates on every start. */
		autoUpdate: z.boolean(),
		/** "Back in about N min." on the last warning; null = off. */
		backInMinutes: z.number().int().nullable(),
		/** Empty: the public branch. */
		branch: z.string(),
		/** Minutes `empty_or_delay` waits at most. */
		maxDelayMinutes: z.number().int(),
		/** When a detected update is applied. */
		policy: SteamUpdatePolicySchema,
		/** Minutes before the restart players are warned, largest first. */
		warnAtMinutes: z.array(z.number().int()),
		/** Warning text; `{minutes}` is replaced. */
		warnMessage: z.string(),
	}),
	/** "Update now" was used and the next start has not finished yet. */
	updatePending: z.boolean(),
	/** When "Update now" was used (ISO), null when nothing is pending. */
	updateRequestedAt: z.string().nullable(),
	/** File check, see {@link SteamUpdateProfile.validate}. */
	validate: z.enum(["always", "none", "once"]),
});
export type SteamUpdatesDto = z.infer<typeof SteamUpdatesDtoSchema>;

export const UpdateSteamSettingsInputSchema = z
	.object({
		autoUpdate: z.boolean().optional(),
		backInMinutes: BackInMinutesSchema.optional(),
		branch: SteamBranchSchema.optional(),
		maxDelayMinutes: MaxDelayMinutesSchema.optional(),
		policy: SteamUpdatePolicySchema.optional(),
		warnAtMinutes: WarnAtMinutesSchema.optional(),
		warnMessage: WarnMessageSchema.optional(),
	})
	.refine(
		(input) => Object.values(input).some((value) => value !== undefined),
		{ message: "Nothing to change" }
	);
export type UpdateSteamSettingsInput = z.infer<
	typeof UpdateSteamSettingsInputSchema
>;

export const SteamUpdateNowResponseSchema = z.object({
	/** The server restarts now to update. */
	restarting: z.boolean(),
	/** Files are checked on that start (`validate` is "once" or "always"). */
	validates: z.boolean(),
});
export type SteamUpdateNowResponse = z.infer<
	typeof SteamUpdateNowResponseSchema
>;

function isoOrNull(value: Date | string | null | undefined): string | null {
	if (value === null || value === undefined) {
		return null;
	}
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** `SteamUpdatesDto.detection` from the stored state. */
export function steamDetectionDto(
	profile: SteamUpdateProfile,
	settings: SteamUpdateSettings | null | undefined
): SteamUpdatesDto["detection"] {
	const detected = settings?.detected ?? null;
	const installed =
		detected?.installedVersion ?? settings?.installedVersion ?? null;
	let latest: string | null = null;
	if (detected) {
		latest = detected.latestVersion || null;
	} else if (settings?.lastCheckedAt && installed) {
		// Checked and not outdated: the installed build is the latest.
		latest = installed;
	}
	return {
		detectedAt: isoOrNull(detected?.detectedAt),
		installedVersion: installed,
		lastCheckedAt: isoOrNull(settings?.lastCheckedAt),
		latestVersion: latest,
		scheduledFor: detected ? isoOrNull(settings?.scheduledFor) : null,
		supported: steamDetectionSupported(profile),
		updateAvailable: detected !== null,
	};
}

/** The API view of a server's settings for its game's profile. */
export function steamUpdatesDto(
	profile: SteamUpdateProfile,
	settings: SteamUpdateSettings | null | undefined
): SteamUpdatesDto {
	const requested = settings?.updateRequestedAt ?? null;
	let beta: SteamBetaCapability | null = null;
	if (profile.beta) {
		beta =
			profile.beta.kind === "switch"
				? { branch: profile.beta.branch, kind: "switch" }
				: { kind: "name", publicName: profile.beta.publicName };
	}
	const policy = steamPolicySettings(settings);
	return {
		autoUpdateSwitch: profile.autoUpdate !== undefined,
		beta,
		detection: steamDetectionDto(profile, settings),
		settings: {
			autoUpdate: !profile.autoUpdate || settings?.autoUpdate !== false,
			backInMinutes: policy.backInMinutes,
			branch: effectiveBranch(profile, settings?.branch),
			maxDelayMinutes: policy.maxDelayMinutes,
			policy: policy.policy,
			warnAtMinutes: policy.warnAtMinutes,
			warnMessage: policy.warnMessage,
		},
		updatePending: requested !== null,
		updateRequestedAt:
			requested === null ? null : new Date(requested).toISOString(),
		validate: profile.validate,
	};
}

/**
 * Check a settings change against the profile. Returns a message for the
 * owner, or null when the change is allowed.
 */
export function steamSettingsProblem(
	profile: SteamUpdateProfile,
	input: UpdateSteamSettingsInput
): string | null {
	if (input.autoUpdate === false && !profile.autoUpdate) {
		return "This game always updates when it starts. Its server image cannot skip the update.";
	}
	const branch = (input.branch ?? "").trim();
	if (branch === "") {
		return null;
	}
	if (!profile.beta) {
		return "This game's server image cannot switch to a beta branch.";
	}
	if (profile.beta.kind === "switch" && branch !== profile.beta.branch) {
		return `This game's server image only offers the "${profile.beta.branch}" branch.`;
	}
	return null;
}
