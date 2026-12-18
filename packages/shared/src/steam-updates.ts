import { z } from "zod";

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

/** An env variable with the value that turns a behaviour on and off. */
export interface SteamEnvSwitch {
	env: string;
	off: string;
	on: string;
}

/** The beta branch control of an image. */
export type SteamBetaControl =
	/** Any branch name; `prefix` goes in front of it in the env value. */
	| { env: string; kind: "name"; prefix?: string; publicName: string }
	/** One fixed branch, switched on and off. */
	| { branch: string; env: string; kind: "switch"; off: string; on: string };

export interface SteamUpdateProfile {
	/**
	 * Present when the image can skip the update on start. The switch is
	 * "on" (update on every start) unless the owner turns it off.
	 */
	autoUpdate?: SteamEnvSwitch;
	/** The beta branch control, when the image has one. */
	beta?: SteamBetaControl;
	/**
	 * File check: "once" sets `validateEnv` to its `on` value for the next
	 * start after "Update now"; "always" means the image checks files on
	 * every start already; "none" means the image cannot check files.
	 */
	validate: "always" | "none" | "once";
	validateEnv?: SteamEnvSwitch;
}

/**
 * Per game, what its image can do. Facts and sources are in
 * findings/steam-updates.md. Terraria and Project Zomboid have the game
 * inside the image (it changes only with an image bump), so they have no row.
 */
export const STEAM_UPDATE_PROFILES: Readonly<
	Record<string, SteamUpdateProfile>
> = {
	// joedwards32/cs2 entry.sh: `app_update 730 -beta "$STEAMAPPVERSION"
	// $VALIDATE` on every start; STEAMAPPVALIDATE=1 adds validate. No
	// variable skips the update.
	cs2: {
		beta: { env: "STEAMAPPVERSION", kind: "name", publicName: "public" },
		validate: "once",
		validateEnv: { env: "STEAMAPPVALIDATE", off: "0", on: "1" },
	},
	// The bring-your-own game (games-custom.ts), steam runner entrypoint.sh:
	// `app_update <id> -beta "$ALCHEMY_STEAM_BETA"` on every start,
	// validate only on the first install.
	"custom-steam": {
		beta: { env: "ALCHEMY_STEAM_BETA", kind: "name", publicName: "public" },
		validate: "none",
	},
	// ceifa/garrysmod:debian-post install.sh: `app_update 4020 validate` on
	// every start.
	gmod: { validate: "always" },
	// left4devops/l4d2 entrypoint: `app_update 222860` on every start.
	l4d2: { validate: "none" },
	// thijsvanloef/palworld-server-docker README: UPDATE_ON_BOOT,
	// INSTALL_BETA_INSIDER; scripts/helper_install.sh runs `app_update
	// 2394010 -beta insiderprogram validate` when the beta is on.
	palworld: {
		autoUpdate: { env: "UPDATE_ON_BOOT", off: "false", on: "true" },
		beta: {
			branch: "insiderprogram",
			env: "INSTALL_BETA_INSIDER",
			kind: "switch",
			off: "false",
			on: "true",
		},
		validate: "none",
	},
	// didstopia/rust-server README: RUST_START_MODE 0 update and start,
	// 2 only start; RUST_BRANCH "-beta <name>".
	rust: {
		autoUpdate: { env: "RUST_START_MODE", off: "2", on: "0" },
		beta: {
			env: "RUST_BRANCH",
			kind: "name",
			prefix: "-beta ",
			publicName: "public",
		},
		validate: "none",
	},
	// wolveix/satisfactory-server README: SKIPUPDATE, STEAMBETA.
	satisfactory: {
		autoUpdate: { env: "SKIPUPDATE", off: "true", on: "false" },
		beta: {
			branch: "experimental",
			env: "STEAMBETA",
			kind: "switch",
			off: "false",
			on: "true",
		},
		validate: "none",
	},
	// cm2network/tf2 entry.sh: `app_update 232250` on every start, no
	// validate, no branch variable.
	tf2: { validate: "none" },
	// community-valheim-tools/valheim-server README: STEAMCMD_ARGS defaults
	// to "validate"; PUBLIC_TEST adds the public test beta flags to it (the
	// image picks the branch; "public-test" is the label). Updates run from
	// UPDATE_CRON while idle; whether it updates on start is not stated, so
	// there is no switch.
	valheim: {
		beta: {
			branch: "public-test",
			env: "PUBLIC_TEST",
			kind: "switch",
			off: "false",
			on: "true",
		},
		validate: "always",
	},
};

/** The update profile of a game, or null when it has no Steam update control. */
export function steamUpdateProfile(gameId: string): SteamUpdateProfile | null {
	return Object.hasOwn(STEAM_UPDATE_PROFILES, gameId)
		? (STEAM_UPDATE_PROFILES[gameId] ?? null)
		: null;
}

/** Whether a game has Steam update controls. */
export function supportsSteamUpdates(gameId: string): boolean {
	return steamUpdateProfile(gameId) !== null;
}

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

/** Settings stored on the server (`GameServer.steamUpdates`). */
export interface SteamUpdateSettings {
	/** False skips the update on start (only for images that can). Unset = on. */
	autoUpdate?: boolean;
	/** Beta branch; empty or unset = the public branch. */
	branch?: string;
	/** Set by "Update now", cleared once a start with the update finished. */
	updateRequestedAt?: Date | string | null;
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
	settings: z.object({
		/** True: the game updates on every start. */
		autoUpdate: z.boolean(),
		/** Empty: the public branch. */
		branch: z.string(),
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
		branch: SteamBranchSchema.optional(),
	})
	.refine(
		(input) => input.autoUpdate !== undefined || input.branch !== undefined,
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
	return {
		autoUpdateSwitch: profile.autoUpdate !== undefined,
		beta,
		settings: {
			autoUpdate: !profile.autoUpdate || settings?.autoUpdate !== false,
			branch: effectiveBranch(profile, settings?.branch),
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
