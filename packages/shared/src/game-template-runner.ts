/**
 * Constants of the runner images behind every game template of kind
 * `steam`: the steam runner (`infra/images/steam-runner`, Linux builds) and
 * the wine runner (`infra/images/wine-runner`, the steam runner plus Wine
 * for Windows-only servers). The entrypoint of both reads the env names
 * below; keep both sides in step.
 */

const UNPUBLISHED_DIGEST = `sha256:${"0".repeat(64)}`;

/**
 * The published steam runner (`infra/images/steam-runner`), pinned by
 * digest: the image the game boot test ran (boot VMs, games batch 1, 13 Dec
 * 2026), pushed to the Alchemy registry, which allows anonymous pulls.
 * Rebuild, boot test and push again before changing it.
 */
export const STEAM_RUNNER_IMAGE =
	"alchemygames.azurecr.io/alchemy/steam-runner@sha256:f842a89e4f5a774126c33593b385a8f7de6f56d087d0af6de6aaeb51d2b1f358";
/** The tag pushed with {@link STEAM_RUNNER_IMAGE}: build date and source commit. */
export const STEAM_RUNNER_IMAGE_TAG =
	"alchemygames.azurecr.io/alchemy/steam-runner:2026-12-13-3b160277";

/**
 * PLACEHOLDER, not a real image: the wine runner is not published yet, so
 * there is no digest to pin. The host ends in `.invalid` (reserved, never
 * resolves) and the digest is all zeros, so a pull can never work. The
 * control plane refuses to start a game with a placeholder image on a real
 * VM (`realVmRefusal` in `apps/server/src/lib/game-rules.ts`); the
 * boot test maps it to an image built on the boot VM (`--image-map`).
 * Replace it with the published reference before a Windows game is passed.
 */
export const WINE_RUNNER_IMAGE_PLACEHOLDER = `wine-runner.invalid/alchemy/wine-runner@${UNPUBLISHED_DIGEST}`;
/** The tag shown next to {@link WINE_RUNNER_IMAGE_PLACEHOLDER}. Also a placeholder. */
export const WINE_RUNNER_IMAGE_TAG_PLACEHOLDER =
	"wine-runner.invalid/alchemy/wine-runner:placeholder";

/** Whether `image` is the placeholder of a runner image that is not published yet. */
export function isPlaceholderImage(image: string): boolean {
	return image === WINE_RUNNER_IMAGE_PLACEHOLDER;
}

/** Where the runner keeps the game: the data mount of every `steam` game. */
export const STEAM_RUNNER_DATA_PATH = "/data";
/** The user the runner image runs as from its first instruction. */
export const STEAM_RUNNER_FILE_OWNER = "1000:1000";

/**
 * Env variables the runner's entrypoint reads. `launch` is written by
 * `resolveGameEnv`, the others by `compileTemplateUnchecked`.
 */
export const STEAM_RUNNER_ENV = {
	/** Steam app id of the dedicated server, digits only. */
	appId: "ALCHEMY_STEAM_APP_ID",
	/** Optional beta branch of the app. */
	beta: "ALCHEMY_STEAM_BETA",
	/**
	 * `virtual`: the runner starts a virtual display (Xvfb) for a Linux
	 * server that needs one. Absent means none (the wine runner always has one).
	 */
	display: "ALCHEMY_DISPLAY",
	/** The launch line: one argument per line. */
	launch: "ALCHEMY_LAUNCH",
	/**
	 * Optional mod of a multi-game app (HLDS app 90: `tfc`, `dod`): the
	 * runner sets it with `app_set_config` before the download.
	 */
	mod: "ALCHEMY_STEAM_MOD",
	/** `windows` for the Windows build (wine runner); absent means `linux`. */
	platform: "ALCHEMY_STEAM_PLATFORM",
	/** `INT` when the game saves on Ctrl+C; absent means SIGTERM. */
	stopSignal: "ALCHEMY_STOP_SIGNAL",
	/** Optional folder inside the data folder the game is started from. */
	workdir: "ALCHEMY_WORKDIR",
} as const;

/** Env key that holds the composed launch line of a game with `launchArgs`. */
export const LAUNCH_ARGS_ENV = STEAM_RUNNER_ENV.launch;
/** Separator between the arguments in {@link LAUNCH_ARGS_ENV}. */
export const LAUNCH_ARGS_SEPARATOR = "\n";
