import { z } from "zod";

import { compileTemplateFiles } from "./game-template-compile";
import {
	composeLaunchLine,
	LAUNCH_ARG_MAX_CHARS,
	launchDefinitionProblems,
	MAX_LAUNCH_ARGS,
} from "./game-template-launch";
import type { TemplateChecks } from "./game-template-rules";
import { LAUNCH_ARGS_ENV, LAUNCH_ARGS_SEPARATOR } from "./game-template-runner";
import {
	GAME_ID_MAX_CHARS,
	GAME_ID_PATTERN,
	type GameTier,
	GameTierSchema,
	schemaIssueLines,
} from "./game-template-schema";
import { LEGACY_SOURCE_GAMES } from "./games-legacy-source";
import { MINECRAFT_GAMES } from "./games-minecraft";
import { MORE_GAMES } from "./games-more";
import { PlanIdSchema } from "./plans";
import { GAME_TEMPLATE_FILES, type TemplateGameId } from "./templates/index";

/**
 * Game catalog. Every game is run inside a Docker container on the game VM by
 * the agent (`apps/agent`). The persistent data directory on the Hetzner
 * Volume is bind-mounted into the container at `dataMountPath`.
 */

/**
 * Game ids every client released before the more-games batch understands.
 * Old native builds parse `GameServerDto.gameId` strictly with this list,
 * so a server of a newer game must not reach a client without the
 * `games-v8` capability (see `gameVisibleToClient` in `@alchemy/shared/api`).
 */
export const LEGACY_GAME_IDS = [
	"minecraft-java",
	"minecraft-bedrock",
	"tf2",
	"cs2",
] as const;
export const LegacyGameIdSchema = z.enum(LEGACY_GAME_IDS);
export type LegacyGameId = z.infer<typeof LegacyGameIdSchema>;

/**
 * The games that are defined in code (this file and `games-more.ts`).
 * Never reorder or remove ids; new games are appended.
 */
export const CoreGameIdSchema = z.enum([
	...LEGACY_GAME_IDS,
	"gmod",
	"l4d2",
	"rust",
	"valheim",
	"palworld",
	"terraria",
	"satisfactory",
	"project-zomboid",
]);
export type CoreGameId = z.infer<typeof CoreGameIdSchema>;

/**
 * A game id: one of the core games, or the id of a game template
 * (`templates/<id>.json`, listed by the generated `templates/index.ts`).
 * A table with one entry per core game is a `Record<CoreGameId, T>`; use
 * {@link withTemplateGames} to give the template games their entry.
 */
export type GameId = CoreGameId | TemplateGameId;

/** Whether a game id is one of the games defined in code. */
export function isCoreGameId(id: string): id is CoreGameId {
	return CoreGameIdSchema.safeParse(id).success;
}

/**
 * The shape of a game id (see `GAME_ID_PATTERN`), without asking whether
 * the game exists. Only for the `id` of a definition, which is checked
 * while the registry is still being built.
 */
const GameSlugSchema = z
	.string()
	.max(GAME_ID_MAX_CHARS)
	.regex(GAME_ID_PATTERN) as unknown as z.ZodType<GameId, string>;

/**
 * A game id the API accepts: a slug that is in the registry ({@link GAMES}),
 * so a core game or a template game of this build.
 */
export const GameIdSchema = z
	.string()
	.max(GAME_ID_MAX_CHARS)
	.regex(GAME_ID_PATTERN)
	.refine((id) => Object.hasOwn(GAMES, id), {
		message: "Unknown game",
	}) as unknown as z.ZodType<GameId, string>;

/** Whether a game id is one clients from before the more-games batch understand. */
export function isLegacyGameId(id: string): id is LegacyGameId {
	return LegacyGameIdSchema.safeParse(id).success;
}

/**
 * What kind of server a game is. Code that used to treat "everything that
 * is not Minecraft" as a Source server switches on this instead.
 *
 * - `minecraft-java`, `minecraft-bedrock`: the two Minecraft editions.
 * - `source`: a Source Dedicated Server (SRCDS): A2S query, `status` on the
 *   console, `kickid` / `banid`, the `connect` command and `steam://connect`.
 * - `generic`: none of the above. Neutral behaviour: the connect card shows
 *   the plain address with the game's `joinHint`, there is no player list
 *   and no player action, and quick commands come from the definition only.
 */
export const GameFamilySchema = z.enum([
	"minecraft-java",
	"minecraft-bedrock",
	"source",
	"generic",
]);
export type GameFamily = z.infer<typeof GameFamilySchema>;

export const PortSchema = z.object({
	/**
	 * Logical name, e.g. "game", "rcon", "sourcetv". Exactly one port is
	 * named "game": the one players connect to (the connect address uses it).
	 */
	name: z.string(),
	port: z.number().int().min(1).max(65_535),
	protocol: z.enum(["tcp", "udp"]),
	/** Whether the port is opened publicly on the Hetzner Firewall. */
	public: z.boolean().default(true),
});
export type Port = z.infer<typeof PortSchema>;

/** An env key as `docker run --env` takes it (`NAME`, `RUST_SERVER_PORT`, `maxplayers`). */
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * A launch flag of a composed argument string (`+rcon_password`,
 * `+host_workshop_collection`, `-authkey`): `+` or `-`, then a name.
 */
const LAUNCH_FLAG = /^[+-][A-Za-z_][A-Za-z0-9_.]*$/;

/**
 * What a value may look like when it is put into a composed launch argument
 * string (see `launchArg` of {@link GameVariableSchema}). The image splits
 * that string on whitespace without quoting, so the value must be one plain
 * word: letters, digits and `_ . : @ , = / % ^ + -` only (so no whitespace,
 * quote, backslash, `$`, backtick, `;`, `&`, `|`, `<`, `>`, glob or control
 * character), and it must not start with `+` or `-`, which would start a
 * new launch flag.
 */
export const LAUNCH_ARG_VALUE_PATTERN =
	/^[A-Za-z0-9_.:@,=/%^][A-Za-z0-9_.:@,=/%^+-]*$/;
/** Longest value accepted in a composed launch argument string. */
export const LAUNCH_ARG_VALUE_MAX_CHARS = 128;
/** Shown by the API when a value does not fit {@link LAUNCH_ARG_VALUE_PATTERN}. */
export const LAUNCH_ARG_VALUE_MESSAGE =
	"Use only letters, digits and _ . : @ , = / % ^ + - without spaces, and do not start with + or -";

/** Whether `value` may be put into a composed launch argument string. */
export function isLaunchArgValue(value: string): boolean {
	return (
		value.length <= LAUNCH_ARG_VALUE_MAX_CHARS &&
		LAUNCH_ARG_VALUE_PATTERN.test(value)
	);
}

/**
 * What a variable is for, so the control plane, the agent, the waker and
 * the panel do not guess env keys per game. At most one variable of a game
 * has each role.
 *
 * - `gslt`: the Steam Game Server Login Token (the GSLT helper shows only
 *   for games that have one, with the definition's `steamAppId`).
 * - `max-players`: the player limit (waker replies, status page).
 * - `rcon-password`: the RCON password of the game.
 * - `server-name`: the name players see in the server browser.
 */
export const GameVariableRoleSchema = z.enum([
	"gslt",
	"max-players",
	"rcon-password",
	"server-name",
]);
export type GameVariableRole = z.infer<typeof GameVariableRoleSchema>;

/** A user-editable startup variable (env var passed to the container). */
export const GameVariableSchema = z.object({
	default: z.string(),
	description: z.string().optional(),
	/**
	 * Translates the stored value into what the image expects, for example a
	 * boolean the image reads as `1` / `0` (`{ false: "0", true: "1" }`) or an
	 * enum with readable options (`{ small: "1", medium: "2", large: "3" }`).
	 * A value without an entry is passed as it is. A value translated to ""
	 * is left out of the env (unless `forceEmpty`).
	 */
	envValues: z.record(z.string(), z.string()).optional(),
	/**
	 * Always pass the variable to the container, even when its value is
	 * empty (v3 H1). Used where the image's own default for an unset
	 * variable is guessable (TF2's join password `SRCDS_PW`): an empty value
	 * means "no password", not "whatever the image ships with".
	 */
	forceEmpty: z.boolean().optional(),
	/**
	 * Server-generated secret (v3 H1). `"random32"`: when the server is
	 * created without an override, the control plane stores
	 * `randomBytes(GENERATED_SECRET_BYTES).toString("base64url")` (32 chars)
	 * as a secret override; the runtime config falls back to an HMAC of the
	 * server secret if the value still resolves empty.
	 */
	generate: z.enum(["random32"]).optional(),
	/**
	 * UI grouping. "workshop" (CS2/TF2 Steam Workshop) and "modpack"
	 * (Minecraft Modrinth modpacks) are surfaced in the Mods tab instead of
	 * Settings; undefined = general startup variable. "runtime" is a
	 * control-plane setting with its own card (the Java runtime, see
	 * `java-runtime.ts`): never passed to the container.
	 */
	group: z.enum(["workshop", "modpack", "runtime"]).optional(),
	/** `type: "number"` only: the value must be a whole number. */
	integer: z.boolean().optional(),
	/**
	 * The env key the image reads. With `launchArg` it is only the name the
	 * value is stored under and is never an env of its own.
	 */
	key: z.string().regex(ENV_KEY),
	label: z.string(),
	/**
	 * The image has no env key for this setting, only one env that holds
	 * extra launch arguments. The variable is then not passed as its own env:
	 * when its value is not empty, `<flag> <value>` is appended to the env
	 * named `env` (after that env's static value, in the order of the
	 * definition's variables). The value must fit
	 * {@link LAUNCH_ARG_VALUE_PATTERN}; {@link resolveGameEnv} throws a
	 * {@link LaunchArgumentError} otherwise.
	 */
	launchArg: z
		.object({
			env: z.string().regex(ENV_KEY),
			flag: z.string().regex(LAUNCH_FLAG),
		})
		.optional(),
	/**
	 * The value goes into the launch line of a game with `launchArgs` (every
	 * variable of such a game has it). It must then fit
	 * {@link LAUNCH_ARG_VALUE_PATTERN}, which {@link variableValueIssue}
	 * checks when the value is set.
	 */
	launchValue: z.boolean().optional(),
	/** `type: "number"` only: largest accepted value. */
	max: z.number().optional(),
	/** `type: "number"` only: smallest accepted value. */
	min: z.number().optional(),
	/** A non-empty value must have at least this many characters. */
	minLength: z.number().int().min(1).optional(),
	optionLabels: z.record(z.string(), z.string()).optional(), // see option-labels.ts
	options: z.array(z.string()).optional(),
	/**
	 * Regex source (compiled with the `u` flag, write it anchored) a
	 * non-empty value must match. For values the image writes into a file
	 * name, a config line or a URL.
	 */
	pattern: z.string().optional(),
	/** Shown when the value does not match `pattern`. */
	patternMessage: z.string().optional(),
	/**
	 * v5 B10: while this variable is empty, internet players cannot join
	 * (CS2 without a GSLT is LAN-only). The wizard, Startup variables tab
	 * and Connect card warn; the server still starts.
	 */
	requiredForPublicPlay: z.boolean().optional(),
	/** Changing this requires a container recreate (always true for env vars, kept for UI hints). */
	requiresRestart: z.boolean().default(true),
	/** What the variable is for (see {@link GameVariableRoleSchema}). */
	role: GameVariableRoleSchema.optional(),
	type: z.enum(["string", "number", "boolean", "enum", "secret"]),
	/** When false the variable is shown read-only. */
	userEditable: z.boolean().default(true),
});
export type GameVariable = z.infer<typeof GameVariableSchema>;

/** Matches a digest-pinned reference: `<repository>@sha256:<64 hex>`. */
const IMAGE_DIGEST_SUFFIX = /@sha256:[a-f0-9]{64}$/;
/**
 * A Docker image reference: `[registry[:port]/]path[:tag][@sha256:<hex>]`.
 * Lower-case repository components, tags of `[\w][\w.-]{0,127}`.
 */
const IMAGE_REFERENCE =
	/^[a-z0-9][a-z0-9._-]*(:[0-9]{1,5})?(\/[a-z0-9][a-z0-9._-]*)*(:[\w][\w.-]{0,127})?(@sha256:[a-f0-9]{64})?$/;
/** Trailing `:tag` of a reference (a `:port` is always followed by `/`). */
const IMAGE_TAG_SUFFIX = /:[\w][\w.-]{0,127}$/;

/** Any Docker image reference: a tag (`repo:tag`) or a digest (`repo@sha256:…`). */
export const ImageReferenceSchema = z
	.string()
	.max(255)
	.regex(IMAGE_REFERENCE, { message: "Must be a Docker image reference" });

/** True when `image` is pinned by digest (`repo@sha256:<64 hex>`, v3 H5). */
export function isDigestPinnedImage(image: string): boolean {
	return IMAGE_DIGEST_SUFFIX.test(image);
}

/** Repository part of an image reference (tag and digest removed). */
export function imageRepository(image: string): string {
	return image.replace(IMAGE_DIGEST_SUFFIX, "").replace(IMAGE_TAG_SUFFIX, "");
}

/**
 * Digest-pinned reference for an image: `pinImageDigest("itzg/x:latest",
 * "sha256:ab…")` is `"itzg/x@sha256:ab…"`. Used by the digest resolver
 * script (`imageTag` -> `image`). Throws on a malformed digest.
 */
export function pinImageDigest(image: string, digest: string): string {
	const pinned = `${imageRepository(image)}@${digest}`;
	if (!isDigestPinnedImage(pinned)) {
		throw new Error(`Invalid image digest "${digest}"`);
	}
	return pinned;
}

/**
 * Linux capabilities the game container gets back after `--cap-drop ALL`
 * (v3 H2) unless the game sets `capAdd`. Enough for images whose entrypoint
 * chowns the data dir and drops to the game user (itzg, SteamCMD images).
 */
export const DEFAULT_CONTAINER_CAP_ADD = [
	"CHOWN",
	"SETUID",
	"SETGID",
	"DAC_OVERRIDE",
	"FOWNER",
] as const;
/** `--pids-limit` of the game container unless the game sets `pidsLimit`. */
export const DEFAULT_CONTAINER_PIDS_LIMIT = 2048;

/** A Linux capability name without the `CAP_` prefix, e.g. "NET_BIND_SERVICE". */
export const CapabilitySchema = z
	.string()
	.regex(/^[A-Z][A-Z_]{1,31}$/, { message: "Must be a capability name" });

/**
 * Values that must never be the effective RCON password of a game whose
 * RCON port is public (v3 H1). Compared case-insensitively after trimming
 * (see {@link isWeakSecret}).
 */
export const WEAK_SECRETS = ["changeme", ""] as const;
/** Random bytes behind a `generate: "random32"` value (base64url: 32 chars). */
export const GENERATED_SECRET_BYTES = 24;

/**
 * A generated secret as it may be stored: base64url with a leading `-`
 * replaced by `_`. A value that starts with `-` would be read as a new
 * switch when it is put into a launch argument string (Garry's Mod
 * `+rcon_password`, and the images of TF2 and CS2 that build their command
 * line from env), and plain base64url starts with `-` in 1 of 64 cases.
 * The control plane passes every new `random32` value and its fallback
 * secret through this.
 */
export function launchSafeSecret(value: string): string {
	return value.startsWith("-") ? `_${value.slice(1)}` : value;
}

export function isWeakSecret(value: string | undefined): boolean {
	const normalized = (value ?? "").trim().toLowerCase();
	return (WEAK_SECRETS as readonly string[]).includes(normalized);
}

export const GameEulaSchema = z.object({
	/** Env var the container reads, e.g. "EULA". */
	envKey: z.string(),
	/** Value that signals acceptance, e.g. "TRUE". */
	envValue: z.string(),
	name: z.string(),
	url: z.string().url(),
});
export type GameEula = z.infer<typeof GameEulaSchema>;

// ---------------------------------------------------------------------------
// Stop grace, extra mounts, quick commands (more-games batch)
// ---------------------------------------------------------------------------

/**
 * `docker run --stop-timeout` and how long the agent waits after SIGTERM
 * before it kills, unless the game sets `stopTimeoutSeconds`.
 */
export const DEFAULT_STOP_TIMEOUT_SECONDS = 10;
/** Upper bound of `stopTimeoutSeconds` (below the control plane's `host.prepareShutdown` timeout). */
export const MAX_STOP_TIMEOUT_SECONDS = 150;
export const StopTimeoutSecondsSchema = z
	.number()
	.int()
	.min(1)
	.max(MAX_STOP_TIMEOUT_SECONDS);

/** Most extra mounts one game may declare. */
export const MAX_EXTRA_MOUNTS = 4;
/** Longest `source` or `target` of an extra mount. */
export const EXTRA_MOUNT_PATH_MAX_CHARS = 255;
/** One path segment of an extra mount: no separator, colon, space or control character. */
const MOUNT_SEGMENT = /^[A-Za-z0-9._-]+$/;

function safeMountSegments(segments: readonly string[]): boolean {
	return (
		segments.length > 0 &&
		segments.every(
			(segment) =>
				MOUNT_SEGMENT.test(segment) && segment !== "." && segment !== ".."
		)
	);
}

/**
 * Whether `source` is a safe extra mount source: a path relative to the
 * game data directory with `/` separators, no leading or trailing slash, no
 * empty, `.` or `..` segment, and only `[A-Za-z0-9._-]` in each segment (so
 * no `:` that would split a `--volume` argument). The agent checks it
 * again, and also that no part of the path on disk is a symlink.
 */
export function isSafeMountSource(source: string): boolean {
	return (
		source.length <= EXTRA_MOUNT_PATH_MAX_CHARS &&
		safeMountSegments(source.split("/"))
	);
}

/**
 * Whether `target` is a safe extra mount target: an absolute container path
 * (not `/` itself) with the same segment rules as {@link isSafeMountSource}.
 */
export function isSafeMountTarget(target: string): boolean {
	return (
		target.length <= EXTRA_MOUNT_PATH_MAX_CHARS &&
		target.startsWith("/") &&
		safeMountSegments(target.slice(1).split("/"))
	);
}

/**
 * One more bind mount of the game container: `<dataDir>/<source>` on the
 * host at `target` in the container. Used where an image declares a
 * `VOLUME` below the data mount (Docker would put an anonymous volume
 * there, which resets on recreate). The agent creates the source directory
 * with the game's file owner; the mounts are part of the config hash.
 */
export const ExtraMountSchema = z.object({
	source: z.string().refine(isSafeMountSource, {
		message:
			"Must be a path relative to the data directory without empty, . or .. segments",
	}),
	target: z.string().refine(isSafeMountTarget, {
		message: "Must be an absolute container path without . or .. segments",
	}),
});
export type ExtraMount = z.infer<typeof ExtraMountSchema>;

/**
 * A quick command under the console input: sent as it is, or a template
 * where the user fills in `{arg}` first (`QUICK_COMMAND_ARG` in
 * `@alchemy/shared/game-quick-commands`).
 */
export const QuickCommandSchema = z.object({
	/** Placeholder for the argument when the command contains `{arg}`. */
	argPlaceholder: z.string().optional(),
	command: z.string().min(1),
	label: z.string().min(1),
});
export type QuickCommand = z.infer<typeof QuickCommandSchema>;

/** Source family only: what the waker's A2S_INFO reply says while the server sleeps. */
export const SourceInfoSchema = z.object({
	/** Game description text (`Team Fortress`). */
	description: z.string().min(1),
	/** Game directory, the `-game` folder (`tf`, `csgo`, `garrysmod`). */
	folder: z.string().regex(/^[a-z0-9_]+$/),
});
export type SourceInfo = z.infer<typeof SourceInfoSchema>;

const DefinitionSchema = z.object({
	/**
	 * The game is new on the platform and its definition has not run on a
	 * real VM yet: the UI shows a "Beta" badge wherever games are picked or
	 * listed. Absent = false.
	 */
	beta: z.boolean().optional(),
	/**
	 * Capabilities added back after `--cap-drop ALL` (v3 H2); defaults to
	 * {@link DEFAULT_CONTAINER_CAP_ADD}. Read through {@link gameContainerLimits}.
	 */
	capAdd: z.array(CapabilitySchema).max(32).optional(),
	/** Files shown as "quick config" shortcuts in the panel, relative to the data dir. */
	configFiles: z.array(z.object({ label: z.string(), path: z.string() })),
	/**
	 * Whether the game reads console commands from the container's stdin.
	 * False: a command typed in the panel, a quick command or a command step
	 * of a schedule reaches nothing, so the panel offers none of them and
	 * `stopCommand` is empty (the game is stopped with SIGTERM).
	 */
	consoleInput: z.boolean(),
	/** Absolute path inside the container where persistent data lives. */
	dataMountPath: z.string(),
	description: z.string(),
	docsUrl: z.string().url().optional(),
	/**
	 * Static env always passed to the container. Values may contain
	 * `{{MEMORY_MB}}`, `{{HEAP_MB}}` (75 percent of the game memory, rounded
	 * down to a whole MB) and `{{PORT_game}}` templates.
	 */
	env: z.record(z.string(), z.string()),
	/**
	 * v5 B7: a license the server operator must accept before the game may
	 * run. Creating a server needs `acceptEula: true`; the container gets
	 * `envKey=envValue` only once accepted (see {@link resolveGameEnv}).
	 */
	eula: GameEulaSchema.optional(),
	/**
	 * More bind mounts from inside the data directory (see
	 * {@link ExtraMountSchema}). Only where an image would otherwise keep
	 * customer data in an anonymous volume.
	 */
	extraMounts: z.array(ExtraMountSchema).max(MAX_EXTRA_MOUNTS).optional(),
	/** What kind of server this is (see {@link GameFamilySchema}). */
	family: GameFamilySchema,
	/** UID:GID the container writes files as (used by the agent to chown uploads). */
	fileOwner: z.string(),
	/**
	 * v5 H10: conservative upper bound of the first boot (create → joinable,
	 * image pull and game download included), in minutes. Shown instead of
	 * a generic "under a minute"; update from measured p95s.
	 */
	firstBootMinutes: z.number().int().min(1).optional(),
	id: GameSlugSchema,
	/**
	 * Docker image the agent pulls. v3 H5: a digest-pinned reference
	 * (`repo@sha256:…`) written by `scripts/resolve-image-digests.ts`; a tag
	 * reference is still accepted until the digests are filled in (the
	 * agent refuses digest-less images only in production behind a flag).
	 */
	image: ImageReferenceSchema,
	/**
	 * Human-readable tag reference (`repo:tag`) shown in the UI and resolved
	 * to `image`'s digest by the weekly digest-bump job. Never pulled.
	 */
	imageTag: ImageReferenceSchema,
	/** Approximate first-install download size in GB (UI hint). */
	installSizeGb: z.number(),
	/**
	 * `generic` games: one short sentence that tells a player how to join
	 * with the address, shown under it on the connect card.
	 */
	joinHint: z.string().optional(),
	/**
	 * Games that run in our steam runner image (game templates of kind
	 * `steam`): the launch line as a list of arguments, the program first.
	 * An argument may contain `{{KEY}}` for a variable of the game,
	 * `{{PORT_<name>}}`, `{{MEMORY_MB}}` and `{{HEAP_MB}}`. With this field
	 * set, no variable is an env of its own: {@link resolveGameEnv} writes
	 * the finished line into the env `LAUNCH_ARGS_ENV`, one argument per
	 * line, and the runner starts it with `exec` (no shell reads it).
	 */
	launchArgs: z
		.array(z.string().min(1).max(LAUNCH_ARG_MAX_CHARS))
		.min(1)
		.max(MAX_LAUNCH_ARGS)
		.optional(),
	/** Minimum RAM in MB the plan must offer. */
	minMemoryMb: z.number().int(),
	name: z.string(),
	/** `--pids-limit` of the container (v3 H2); defaults to {@link DEFAULT_CONTAINER_PIDS_LIMIT}. */
	pidsLimit: z.number().int().min(64).max(65_536).optional(),
	ports: z.array(PortSchema),
	/** How the agent counts players for auto-hibernate. */
	query: z.enum(["minecraft", "a2s", "none"]),
	/**
	 * The port the query protocol answers on, where it is not the game port
	 * (Rust 28017, Valheim 2457). Must be one of `ports`. The control plane
	 * passes it as `GameRuntimeConfig.queryPort`; absent = the agent picks
	 * the first port of the query's protocol, as before.
	 */
	queryPort: z.number().int().min(1).max(65_535).optional(),
	/**
	 * Quick commands under the console input, in UI order. An empty list
	 * hides the row. Must be empty when `consoleInput` is false.
	 */
	quickCommands: z.array(QuickCommandSchema),
	/**
	 * The one plan highlighted (and preselected) for this game in the
	 * pricing and deploy UI (v3 U1). Must support the game.
	 */
	recommendedPlan: PlanIdSchema,
	shortName: z.string(),
	/** `source` family: required, see {@link SourceInfoSchema}. */
	sourceInfo: SourceInfoSchema.optional(),
	/** Regex (string) that, when matched in console output, marks the server as fully started. */
	startedPattern: z.string(),
	/**
	 * Steam app id of the game client (not of the dedicated server), where
	 * the game is on Steam: 440 for TF2, 4000 for Garry's Mod. The GSLT
	 * helper names it, and the waker's Source reply carries it.
	 */
	steamAppId: z.number().int().min(1).optional(),
	/**
	 * Console command used for graceful stop (sent to stdin) before SIGTERM.
	 * "" = none: the game is stopped with SIGTERM right away.
	 */
	stopCommand: z.string(),
	/**
	 * Seconds the game gets to save and exit after SIGTERM (the `docker run
	 * --stop-timeout` value and the agent's wait before it kills). Absent =
	 * {@link DEFAULT_STOP_TIMEOUT_SECONDS}. Read through
	 * {@link gameStopTimeoutSeconds}.
	 */
	stopTimeoutSeconds: StopTimeoutSecondsSchema.optional(),
	/**
	 * What the platform offers for the game (see `GameTier`). Absent means
	 * `full`, so clients from before game templates keep parsing. Read it
	 * through {@link gameTier}.
	 */
	tier: GameTierSchema.optional(),
	variables: z.array(GameVariableSchema),
	/**
	 * Whether the waker can answer for this game while it sleeps and wake it
	 * when a player joins (Minecraft and Source protocols). False: the
	 * server never wakes on connect, the API refuses `autoWake` and the UI
	 * does not promise it; a static IP still works.
	 */
	wakeOnConnect: z.boolean(),
});

type DefinitionInput = z.infer<typeof DefinitionSchema>;

/** Whether `pattern` compiles as a regex with the `u` flag. */
function isValidPattern(pattern: string): boolean {
	try {
		return new RegExp(pattern, "u").source.length > 0;
	} catch {
		return false;
	}
}

/** Rules that tie the fields of one variable together. */
function variableProblems(variable: DefinitionInput["variables"][number]) {
	const problems: string[] = [];
	const numeric = variable.type === "number";
	if (
		!numeric &&
		(variable.integer !== undefined ||
			variable.min !== undefined ||
			variable.max !== undefined)
	) {
		problems.push("integer, min and max need type number");
	}
	if (
		variable.min !== undefined &&
		variable.max !== undefined &&
		variable.min > variable.max
	) {
		problems.push("min is above max");
	}
	if (variable.pattern !== undefined && !isValidPattern(variable.pattern)) {
		problems.push("pattern is not a valid regex");
	}
	if (variable.launchArg && variable.forceEmpty) {
		problems.push("a launch argument cannot be forceEmpty");
	}
	if (variable.launchArg && variable.envValues) {
		problems.push("a launch argument cannot have envValues");
	}
	if (
		variable.launchArg &&
		variable.default !== "" &&
		!isLaunchArgValue(variable.default)
	) {
		problems.push("default does not fit a launch argument");
	}
	return problems;
}

/** Rules that tie one variable to the env of its game. */
function variableEnvProblems(
	variable: DefinitionInput["variables"][number],
	game: DefinitionInput,
	ownEnvKeys: ReadonlySet<string>
): string[] {
	const problems: string[] = [];
	if (!variable.launchArg && variable.key in game.env) {
		problems.push("also a static env");
	}
	if (variable.launchArg && ownEnvKeys.has(variable.launchArg.env)) {
		problems.push(`${variable.launchArg.env} is a customer variable`);
	}
	if (variable.launchArg && variable.key === variable.launchArg.env) {
		problems.push("composes into itself");
	}
	return problems;
}

/** Rules that tie the variables of a game to each other and to its env. */
function variableSetProblems(game: DefinitionInput): string[] {
	const problems: string[] = [];
	const keys = new Set<string>();
	const roles = new Set<string>();
	const ownEnvKeys = new Set(
		game.variables.filter((v) => !v.launchArg).map((v) => v.key)
	);
	for (const variable of game.variables) {
		const own = [
			...variableProblems(variable),
			...variableEnvProblems(variable, game, ownEnvKeys),
		];
		if (keys.has(variable.key)) {
			own.push("declared twice");
		}
		keys.add(variable.key);
		if (variable.role && roles.has(variable.role)) {
			own.push(`role ${variable.role} is taken`);
		}
		if (variable.role) {
			roles.add(variable.role);
		}
		for (const problem of own) {
			problems.push(`${variable.key}: ${problem}`);
		}
	}
	if (game.eula && ownEnvKeys.has(game.eula.envKey)) {
		problems.push(`${game.eula.envKey}: the EULA env is a customer variable`);
	}
	return problems;
}

/** Rules for the ports and the query port of a game. */
function portProblems(game: DefinitionInput): string[] {
	const problems: string[] = [];
	if (game.ports.filter((port) => port.name === "game").length !== 1) {
		problems.push('exactly one port must be named "game"');
	}
	const portKeys = game.ports.map((port) => `${port.port}/${port.protocol}`);
	if (new Set(portKeys).size !== portKeys.length) {
		problems.push("a port is listed twice");
	}
	if (
		game.queryPort !== undefined &&
		!game.ports.some(
			(port) =>
				port.port === game.queryPort &&
				port.protocol === (game.query === "minecraft" ? "tcp" : "udp")
		)
	) {
		problems.push("queryPort is not one of the ports");
	}
	if (game.queryPort !== undefined && game.query === "none") {
		problems.push("queryPort without a query");
	}
	return problems;
}

/** Rules that tie the console and the family fields of a game together. */
function familyProblems(game: DefinitionInput): string[] {
	const problems: string[] = [];
	if (!game.consoleInput && game.quickCommands.length > 0) {
		problems.push("quick commands need consoleInput");
	}
	if (!game.consoleInput && game.stopCommand !== "") {
		problems.push("a stop command needs consoleInput");
	}
	if (
		game.family === "source" &&
		!(game.sourceInfo && game.steamAppId !== undefined)
	) {
		problems.push("a source game needs sourceInfo and steamAppId");
	}
	// A2S_INFO carries the app id as an unsigned 16 bit number.
	if (game.family === "source" && (game.steamAppId ?? 0) > 65_535) {
		problems.push("the steamAppId of a source game must fit 16 bits");
	}
	if (game.family === "generic" && !game.joinHint) {
		problems.push("a generic game needs a joinHint");
	}
	if (game.family === "generic" && game.wakeOnConnect) {
		problems.push("generic games have no wake protocol");
	}
	return problems;
}

/** Rules for the extra mounts of a game. */
function extraMountProblems(game: DefinitionInput): string[] {
	const problems: string[] = [];
	const targets = new Set<string>();
	for (const mount of game.extraMounts ?? []) {
		const inside = `${game.dataMountPath}/`;
		if (
			mount.target === game.dataMountPath ||
			game.dataMountPath.startsWith(`${mount.target}/`)
		) {
			problems.push(`extra mount ${mount.target} hides the data mount`);
		}
		if (
			mount.target.startsWith(inside) &&
			mount.target.slice(inside.length) !== mount.source
		) {
			problems.push(
				`extra mount ${mount.target} must map to the same path in the data directory`
			);
		}
		if (targets.has(mount.target)) {
			problems.push(`extra mount ${mount.target} is listed twice`);
		}
		targets.add(mount.target);
	}
	return problems;
}

export const GameDefinitionSchema = DefinitionSchema.superRefine(
	(game, context) => {
		for (const message of [
			...portProblems(game),
			...familyProblems(game),
			...extraMountProblems(game),
			...variableSetProblems(game),
			...launchDefinitionProblems(game, isLaunchArgValue),
		]) {
			context.addIssue({ code: "custom", message });
		}
	}
);
export type GameDefinition = z.infer<typeof GameDefinitionSchema>;

/** Issues {@link GameDefinitionSchema} finds in a definition, one line each. */
export function gameDefinitionIssues(definition: unknown): string[] {
	const parsed = GameDefinitionSchema.safeParse(definition);
	if (parsed.success) {
		return [];
	}
	return schemaIssueLines(parsed.error);
}

/**
 * What the game template rules need from this file (see
 * `./game-template-rules`, which cannot import it at run time).
 */
export const GAME_TEMPLATE_CHECKS: TemplateChecks = {
	defaultCapAdd: DEFAULT_CONTAINER_CAP_ADD,
	defaultPidsLimit: DEFAULT_CONTAINER_PIDS_LIMIT,
	definitionIssues: gameDefinitionIssues,
	isDigestPinnedImage,
};

/** The games defined in code. {@link GAMES} adds the template games. */
const CORE_GAMES: Record<CoreGameId, GameDefinition> = {
	cs2: LEGACY_SOURCE_GAMES.cs2,
	"minecraft-bedrock": MINECRAFT_GAMES["minecraft-bedrock"],
	"minecraft-java": MINECRAFT_GAMES["minecraft-java"],
	tf2: LEGACY_SOURCE_GAMES.tf2,
	...MORE_GAMES,
};

/**
 * The registry: the core games, then every game template in file name
 * order. A template that fails its schema, a security rule or the
 * definition rules throws here (a `GameTemplateError` with the file name
 * and every reason), so the build and the API start stop. Nothing loads
 * half.
 */
export const GAMES: Record<GameId, GameDefinition> = {
	...CORE_GAMES,
	...(compileTemplateFiles(
		GAME_TEMPLATE_FILES,
		GAME_TEMPLATE_CHECKS,
		Object.keys(CORE_GAMES)
	) as Record<TemplateGameId, GameDefinition>),
};

export const GAME_LIST: GameDefinition[] = Object.values(GAMES);

export function getGame(id: string): GameDefinition | undefined {
	return Object.hasOwn(GAMES, id) ? GAMES[id as GameId] : undefined;
}

/** What the platform offers for a game, with the default (`full`) applied. */
export function gameTier(game: Pick<GameDefinition, "tier">): GameTier {
	return game.tier ?? "full";
}

/** Whether a game comes from a community template (see `GameTier`). */
export function isCommunityGame(game: Pick<GameDefinition, "tier">): boolean {
	return gameTier(game) === "community";
}

/** The games that come from a template file, in file name order. */
export function templateGames(): GameDefinition[] {
	return GAME_LIST.filter((game) => !isCoreGameId(game.id));
}

/**
 * A table with one entry per game: the entries of the core games as they
 * are written, and for every template game what `forTemplate` gives for its
 * definition. So a table keyed by game id stays total when a template is
 * added.
 */
export function withTemplateGames<T>(
	core: Record<CoreGameId, T>,
	forTemplate: (game: GameDefinition) => T
): Record<GameId, T> {
	const table: Record<string, T> = { ...core };
	for (const game of templateGames()) {
		table[game.id] = forTemplate(game);
	}
	return table as Record<GameId, T>;
}

/** Container hardening limits of a game with the defaults applied (v3 H2). */
export function gameContainerLimits(game: GameDefinition): {
	capAdd: string[];
	pidsLimit: number;
} {
	return {
		capAdd: [...(game.capAdd ?? DEFAULT_CONTAINER_CAP_ADD)],
		pidsLimit: game.pidsLimit ?? DEFAULT_CONTAINER_PIDS_LIMIT,
	};
}

/** Keys of the variables the control plane generates at create time (v3 H1). */
export function generatedVariableKeys(game: GameDefinition): string[] {
	return game.variables
		.filter((variable) => variable.generate !== undefined)
		.map((variable) => variable.key);
}

/** Whether the game exposes RCON on a public port (weak RCON secrets are then refused, v3 H1). */
export function hasPublicRcon(game: GameDefinition): boolean {
	return game.ports.some((port) => port.name === "rcon" && port.public);
}

/** Whether the UI shows the "Beta" badge for a game. */
export function isBetaGame(game: Pick<GameDefinition, "beta">): boolean {
	return game.beta === true;
}

/** Ids of the games of a family, in catalog order. */
export function gamesOfFamily(family: GameFamily): GameId[] {
	return GAME_LIST.filter((game) => game.family === family).map(
		(game) => game.id
	);
}

/** The game's stop grace in seconds with the default applied. */
export function gameStopTimeoutSeconds(
	game: Pick<GameDefinition, "stopTimeoutSeconds">
): number {
	return game.stopTimeoutSeconds ?? DEFAULT_STOP_TIMEOUT_SECONDS;
}

/** The variable of a game that has `role`, if any. */
export function gameVariableWithRole(
	game: Pick<GameDefinition, "variables">,
	role: GameVariableRole
): GameVariable | undefined {
	return game.variables.find((variable) => variable.role === role);
}

/**
 * Env keys that hold composed launch arguments (Garry's Mod `ARGS`). Their
 * value contains every `launchArg` variable, secrets included, so they are
 * treated as secret wherever env values are shown or logged.
 */
export function composedEnvKeys(
	game: Pick<GameDefinition, "launchArgs" | "variables">
): string[] {
	const keys = new Set<string>();
	// The launch line of a steam runner game holds its variables too.
	if (game.launchArgs) {
		keys.add(LAUNCH_ARGS_ENV);
	}
	for (const variable of game.variables) {
		if (variable.launchArg) {
			keys.add(variable.launchArg.env);
		}
	}
	return [...keys];
}

/**
 * Whether the agent can tell how many players are online (so idle sleep
 * works): the game answers a query protocol, or it is a Minecraft or Source
 * game whose console lists players. False for `generic` games without a
 * query: they never sleep on idle, and the UI must not promise it.
 */
export function gameCountsPlayers(
	game: Pick<GameDefinition, "family" | "query">
): boolean {
	return game.query !== "none" || game.family !== "generic";
}

/** Longest startup variable value the API accepts. */
export const VARIABLE_VALUE_MAX_CHARS = 1024;
const VARIABLE_MULTILINE = /[\r\n\0]/;
const NUMBER_VALUE = /^-?\d+(\.\d+)?$/;
const INTEGER_VALUE = /^-?\d+$/;

function numberValueIssue(
	variable: GameVariable,
	value: string
): string | null {
	if (!NUMBER_VALUE.test(value)) {
		return "Must be a number";
	}
	if (variable.integer && !INTEGER_VALUE.test(value)) {
		return "Must be a whole number";
	}
	const parsed = Number(value);
	if (variable.min !== undefined && parsed < variable.min) {
		return `Must be at least ${variable.min}`;
	}
	if (variable.max !== undefined && parsed > variable.max) {
		return `Must be at most ${variable.max}`;
	}
	return null;
}

function typedValueIssue(variable: GameVariable, value: string): string | null {
	switch (variable.type) {
		case "number":
			return numberValueIssue(variable, value);
		case "boolean":
			return value === "true" || value === "false"
				? null
				: 'Must be "true" or "false"';
		case "enum":
			return !variable.options || variable.options.includes(value)
				? null
				: `Must be one of: ${variable.options.join(", ")}`;
		default:
			return null;
	}
}

/**
 * Why `value` is not acceptable for `variable`, or null when it is. The one
 * place the value rules of the catalog live: single line, length, type
 * (number, boolean, enum), `integer` / `min` / `max`, `minLength`,
 * `pattern` and, for a `launchArg` variable, {@link LAUNCH_ARG_VALUE_PATTERN}.
 * An empty value is always fine (it resets the variable to its default).
 * The API (`validateVariables` in `@alchemy/db/variables`) and the deploy
 * wizard both call it; masked secrets, read-only variables and weak
 * generated secrets are the caller's business.
 */
export function variableValueIssue(
	variable: GameVariable,
	value: string
): string | null {
	if (value.length > VARIABLE_VALUE_MAX_CHARS) {
		return `Must be at most ${VARIABLE_VALUE_MAX_CHARS} characters`;
	}
	if (VARIABLE_MULTILINE.test(value)) {
		return "Must be a single line";
	}
	if (value === "") {
		return null;
	}
	const typed = typedValueIssue(variable, value);
	if (typed) {
		return typed;
	}
	if (variable.minLength !== undefined && value.length < variable.minLength) {
		return `Must be at least ${variable.minLength} characters`;
	}
	if (
		variable.pattern !== undefined &&
		!new RegExp(variable.pattern, "u").test(value)
	) {
		return variable.patternMessage ?? "Has characters that are not allowed";
	}
	if (
		(variable.launchArg || variable.launchValue) &&
		!isLaunchArgValue(value)
	) {
		return LAUNCH_ARG_VALUE_MESSAGE;
	}
	return null;
}

/**
 * Thrown by {@link resolveGameEnv} when a value that would go into a
 * composed launch argument string does not fit
 * {@link LAUNCH_ARG_VALUE_PATTERN}. The message never contains the value
 * (it may be a password).
 */
export class LaunchArgumentError extends Error {
	readonly gameId: string;
	readonly key: string;
	constructor(gameId: string, key: string) {
		super(
			`Refusing to start ${gameId}: ${key} cannot be used as a launch argument. ${LAUNCH_ARG_VALUE_MESSAGE}`
		);
		this.name = "LaunchArgumentError";
		this.gameId = gameId;
		this.key = key;
	}
}

const PORT_TEMPLATE = /\{\{PORT_(\w+)\}\}/g;

/** Share of the game memory a `{{HEAP_MB}}` template stands for. */
export const HEAP_MEMORY_RATIO = 0.75;

/** `{{HEAP_MB}}`: 75 percent of the game memory, rounded down to a whole MB. */
export function heapMemoryMb(memoryMb: number): number {
	return Math.floor(memoryMb * HEAP_MEMORY_RATIO);
}

/** What the image gets for a stored value (see `envValues`). */
function envValueOf(variable: GameVariable, value: string): string {
	const mapped = variable.envValues;
	return mapped && Object.hasOwn(mapped, value) ? (mapped[value] ?? "") : value;
}

export interface ResolveGameEnvContext {
	eulaAccepted?: boolean;
	/**
	 * Called for a `generate` variable that resolves empty (no override, or
	 * an empty one): the control plane returns its per-server fallback
	 * secret. Needed before the env is built, because a `launchArg` variable
	 * has no env of its own to patch afterwards.
	 */
	fillGenerated?: (variable: GameVariable) => string | undefined;
	memoryMb: number;
}

/**
 * Resolve the container env for a game: static env + variable defaults +
 * user overrides (empty values are left out unless the variable is
 * `forceEmpty`), with `{{MEMORY_MB}}`, `{{HEAP_MB}}` and `{{PORT_<name>}}`
 * templates expanded.
 *
 * A variable with `envValues` is translated first. A variable with
 * `launchArg` is not an env of its own: `<flag> <value>` is appended to the
 * env it names; a value that does not fit {@link LAUNCH_ARG_VALUE_PATTERN}
 * throws a {@link LaunchArgumentError}.
 *
 * v5 B7: for a game with an `eula`, `eula.envKey=eula.envValue` is added
 * only when `ctx.eulaAccepted` is true (see {@link eulaEnvAllowed}).
 * Omitting `eulaAccepted` keeps the pre-v5 behaviour (accepted) for
 * callers that predate the field.
 */
export function resolveGameEnv(
	game: GameDefinition,
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): Record<string, string> {
	const env: Record<string, string> = { ...game.env };
	if (game.eula && (ctx.eulaAccepted ?? true)) {
		env[game.eula.envKey] = game.eula.envValue;
	}
	const launchArgs = new Map<string, string[]>();
	// A game with `launchArgs` has no variable env: every value goes into
	// the launch line, built below.
	const envVariables = game.launchArgs ? [] : game.variables;
	for (const variable of envVariables) {
		// Control-plane settings (the Java runtime) never reach the container.
		if (variable.group === "runtime") {
			continue;
		}
		const value = resolvedVariableValue(variable, overrides, ctx);
		if (variable.launchArg) {
			if (value === "") {
				continue;
			}
			if (!isLaunchArgValue(value)) {
				throw new LaunchArgumentError(game.id, variable.key);
			}
			const parts = launchArgs.get(variable.launchArg.env) ?? [];
			parts.push(`${variable.launchArg.flag} ${value}`);
			launchArgs.set(variable.launchArg.env, parts);
			continue;
		}
		const mapped = envValueOf(variable, value);
		if (mapped !== "" || variable.forceEmpty) {
			env[variable.key] = mapped;
		}
	}
	for (const [key, parts] of launchArgs) {
		env[key] = [env[key] ?? "", ...parts]
			.filter((part) => part !== "")
			.join(" ");
	}
	if (game.launchArgs) {
		env[LAUNCH_ARGS_ENV] = launchLineEnv(game, game.launchArgs, overrides, ctx);
	}
	return Object.fromEntries(
		Object.entries(env).map(([k, v]) => [
			k,
			expandEnvTemplates(game, ctx.memoryMb, v),
		])
	);
}

/**
 * The value of {@link LAUNCH_ARGS_ENV} for a game with `launchArgs`: the
 * launch line with the variables filled in, one argument per line. A value
 * that does not fit {@link LAUNCH_ARG_VALUE_PATTERN} throws a
 * {@link LaunchArgumentError}: it could otherwise hold a line break, which
 * ends an argument.
 */
function launchLineEnv(
	game: GameDefinition,
	launchArgs: readonly string[],
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): string {
	const values = new Map(
		game.variables.map((variable) => [
			variable.key,
			envValueOf(variable, resolvedVariableValue(variable, overrides, ctx)),
		])
	);
	return composeLaunchLine(launchArgs, values, {
		isValue: isLaunchArgValue,
		refuse: (key: string): never => {
			throw new LaunchArgumentError(game.id, key);
		},
	}).join(LAUNCH_ARGS_SEPARATOR);
}

/** Override or default of a variable, with the generated fallback when empty. */
function resolvedVariableValue(
	variable: GameVariable,
	overrides: Record<string, string>,
	ctx: ResolveGameEnvContext
): string {
	const value = overrides[variable.key] ?? variable.default;
	if (value === "" && variable.generate && ctx.fillGenerated) {
		return ctx.fillGenerated(variable) ?? "";
	}
	return value;
}

/** `{{MEMORY_MB}}`, `{{HEAP_MB}}` and `{{PORT_<name>}}` in an env value. */
function expandEnvTemplates(
	game: GameDefinition,
	memoryMb: number,
	value: string
): string {
	return value
		.replaceAll("{{MEMORY_MB}}", String(memoryMb))
		.replaceAll("{{HEAP_MB}}", String(heapMemoryMb(memoryMb)))
		.replace(PORT_TEMPLATE, (_, name: string) =>
			String(game.ports.find((p) => p.name === name)?.port ?? "")
		);
}

/** Whether creating or (re)starting a server of this game needs EULA acceptance (B7). */
export function gameRequiresEula(game: GameDefinition): boolean {
	return game.eula !== undefined;
}

/**
 * Whether the runtime config may carry the EULA env (B7): the game has
 * none, the operator accepted it, or the server predates v5 and has not
 * been restarted or redeployed by a user since (`legacy`; those actions
 * are refused with 409 `eula_required` until accepted).
 */
export function eulaEnvAllowed(
	game: GameDefinition,
	server: { eulaAcceptedAt: Date | string | null | undefined; legacy: boolean }
): boolean {
	return (
		game.eula === undefined ||
		(server.eulaAcceptedAt !== null && server.eulaAcceptedAt !== undefined) ||
		server.legacy
	);
}

/**
 * Variables marked `requiredForPublicPlay` that resolve empty with these
 * overrides (B10): the UI warns that internet players cannot join.
 */
export function missingPublicPlayVariables(
	game: GameDefinition,
	overrides: Record<string, string>
): GameVariable[] {
	return game.variables.filter(
		(variable) =>
			variable.requiredForPublicPlay === true &&
			(overrides[variable.key] ?? variable.default).trim() === ""
	);
}
