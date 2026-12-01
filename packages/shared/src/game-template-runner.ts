/**
 * Constants of the steam runner image (`infra/images/steam-runner`), the
 * one image behind every game template of kind `steam`. The entrypoint of
 * that image reads the env names below; keep both sides in step.
 */

/**
 * PLACEHOLDER, not a real image. The steam runner image
 * (`infra/images/steam-runner`) has not been built or published, so there
 * is no digest to pin yet. The host name ends in `.invalid` (reserved, it
 * never resolves) and the digest is all zeros, so a pull can never work.
 * Replace both constants with the real reference once Infra has built the
 * image. The control plane refuses to run a game with this image on a real
 * VM (see `templateGameRefusal` in `apps/server/src/lib/game-rules.ts`).
 */
export const STEAM_RUNNER_IMAGE_PLACEHOLDER = `steam-runner.invalid/alchemy/steam-runner@sha256:${"0".repeat(64)}`;
/** The tag shown next to {@link STEAM_RUNNER_IMAGE_PLACEHOLDER}. Also a placeholder. */
export const STEAM_RUNNER_IMAGE_TAG_PLACEHOLDER =
	"steam-runner.invalid/alchemy/steam-runner:placeholder";

/** Whether `image` is the placeholder of the runner image that is not built yet. */
export function isPlaceholderImage(image: string): boolean {
	return image === STEAM_RUNNER_IMAGE_PLACEHOLDER;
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
	/** The launch line: one argument per line. */
	launch: "ALCHEMY_LAUNCH",
	/** `INT` when the game saves on Ctrl+C; absent means SIGTERM. */
	stopSignal: "ALCHEMY_STOP_SIGNAL",
	/** Optional folder inside the data folder the game is started from. */
	workdir: "ALCHEMY_WORKDIR",
} as const;

/** Env key that holds the composed launch line of a game with `launchArgs`. */
export const LAUNCH_ARGS_ENV = STEAM_RUNNER_ENV.launch;
/** Separator between the arguments in {@link LAUNCH_ARGS_ENV}. */
export const LAUNCH_ARGS_SEPARATOR = "\n";
