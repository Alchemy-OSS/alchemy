/**
 * Steam update profiles: what each game image can do with SteamCMD on start
 * (see steam-updates.ts). Split out of steam-updates.ts for the line rule.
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
	 * #93: the console command that shows a chat line to players (Source
	 * `say`). Absent: the game gets no in-game warnings.
	 */
	chatCommand?: "say";
	/**
	 * #93: the server prints "MasterRequestRestart" when Steam wants it
	 * updated (Source 1 servers), read from its console as a detection.
	 */
	masterRestartLine?: boolean;
	/**
	 * File check: "once" sets `validateEnv` to its `on` value for the next
	 * start after "Update now"; "always" means the image checks files on
	 * every start already; "none" means the image cannot check files.
	 */
	validate: "always" | "none" | "once";
	validateEnv?: SteamEnvSwitch;
	/**
	 * #93 detection: the Steam app id that `ISteamApps/UpToDateCheck`
	 * answers for, and the `steam.inf` path (relative to the data mount)
	 * whose `PatchVersion` is the installed build. Absent: no polling.
	 */
	versionCheck?: { appId: number; file: string };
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
	// UpToDateCheck for 730 takes the dotted PatchVersion of
	// game/csgo/steam.inf (checked by hand: 1.42.0.2 is up to date).
	cs2: {
		beta: { env: "STEAMAPPVERSION", kind: "name", publicName: "public" },
		chatCommand: "say",
		validate: "once",
		validateEnv: { env: "STEAMAPPVALIDATE", off: "0", on: "1" },
		versionCheck: { appId: 730, file: "game/csgo/steam.inf" },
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
	// steam.inf is not a reliable build number for UpToDateCheck (4000
	// calls unrelated values current), so only the console signal detects.
	gmod: { chatCommand: "say", masterRestartLine: true, validate: "always" },
	// left4devops/l4d2 entrypoint: `app_update 222860` on every start. The
	// data mount is /addons, so steam.inf cannot be read: console signal only.
	l4d2: { chatCommand: "say", masterRestartLine: true, validate: "none" },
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
	// validate, no branch variable. UpToDateCheck for 440 takes the
	// PatchVersion of tf/steam.inf.
	tf2: {
		chatCommand: "say",
		masterRestartLine: true,
		validate: "none",
		versionCheck: { appId: 440, file: "tf/steam.inf" },
	},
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
