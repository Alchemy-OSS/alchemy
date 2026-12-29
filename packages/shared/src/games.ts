import { z } from "zod";

import { ContainerCommandSchema, onTerminal } from "./game-command";
import { GameEulaSchema, MINECRAFT_EULA } from "./game-eula";
import {
	CS2_QUICK_COMMANDS,
	MINECRAFT_BEDROCK_QUICK_COMMANDS,
	MINECRAFT_JAVA_QUICK_COMMANDS,
	TF2_QUICK_COMMANDS,
} from "./game-quick-commands";
import { compileTemplateFiles } from "./game-template-compile";
import {
	LAUNCH_ARG_MAX_CHARS,
	launchDefinitionProblems,
	MAX_LAUNCH_ARGS,
} from "./game-template-launch";
import type { TemplateChecks } from "./game-template-rules";
import { LAUNCH_ARGS_ENV } from "./game-template-runner";
import {
	GAME_ID_MAX_CHARS,
	GAME_ID_PATTERN,
	schemaIssueLines,
} from "./game-template-schema";
import {
	CUSTOM_GAMES,
	type CustomGameId,
	CustomGameIdSchema,
} from "./games-custom";
import { MORE_GAMES } from "./games-more";
import { PASSED_GAME_IDS } from "./games-passed";
import {
	SCRIPTED_GAMES,
	type ScriptedGameId,
	ScriptedGameIdSchema,
} from "./games-scripted";
import { PlanIdSchema } from "./plans";
import { withRecommendedPlans } from "./plans-v9-switch";
import { SOURCE_REGION_FIELDS } from "./source-regions";
import {
	GAME_TEMPLATE_FILES,
	GAME_TEMPLATE_IDS,
	type TemplateGameId,
} from "./templates/index";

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
 * The games defined in code (this file and `games-more.ts`). Never reorder
 * or remove ids; new games are appended.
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
 * A game of the registry: a core game, a game with a start script of its own
 * (`games-scripted.ts`), the bring-your-own game (`games-custom.ts`) or a
 * game template (`templates/<id>.json`, listed by the generated
 * `templates/index.ts`).
 * Being in the registry is not being offered: customers see and create
 * only the passed games (`./games-passed`), and create the bring-your-own
 * game (`isCreatableGame` of `./game-tier`). The API reference lists those
 * only. A table with one entry per core game is a `Record<CoreGameId, T>`;
 * {@link withTemplateGames} gives every other game its entry.
 */
export const GameIdSchema = z
	.enum([
		...CoreGameIdSchema.options,
		...ScriptedGameIdSchema.options,
		...CustomGameIdSchema.options,
		...GAME_TEMPLATE_IDS,
	])
	.meta({ enum: [...PASSED_GAME_IDS] });
export type GameId =
	| CoreGameId
	| ScriptedGameId
	| CustomGameId
	| TemplateGameId;

/** Whether a game id is one of the core games. */
export function isCoreGameId(id: string): id is CoreGameId {
	return CoreGameIdSchema.safeParse(id).success;
}

/** The shape of a game id, for the `id` of a definition (also of a template). */
const GameSlugSchema = z
	.string()
	.max(GAME_ID_MAX_CHARS)
	.regex(GAME_ID_PATTERN) as unknown as z.ZodType<GameId, string>;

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

/**
 * What the platform offers for a game.
 *
 * - `full`: wake when a player joins (where the protocol allows), the
 *   settings form, mods and player tools where they exist.
 * - `community`: the game runs from a community template. Start, stop,
 *   console, files, backups, SFTP and sleep work.
 *
 * The tier says what works, not whether customers see the game: that is
 * the passed list (`./games-passed`, read through `./game-tier`).
 */
export const GameTierSchema = z.enum(["full", "community"]);
export type GameTier = z.infer<typeof GameTierSchema>;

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
	 * {@link LAUNCH_ARG_VALUE_PATTERN}; `resolveGameEnv` (`./games-env`) throws a
	 * `LaunchArgumentError` otherwise.
	 */
	launchArg: z
		.object({
			env: z.string().regex(ENV_KEY),
			flag: z.string().regex(LAUNCH_FLAG),
		})
		.optional(),
	/**
	 * The value is a whole start command (`./start-command`): split into
	 * arguments, checked with the launch line rules and written into the env
	 * `key`, one argument per line, for the runner to `exec`. Only for the
	 * bring-your-own game (`./games-custom`).
	 */
	launchLine: z.boolean().optional(),
	/**
	 * The value goes into the launch line of a game with `launchArgs` (every
	 * variable of such a game has it), so it must fit
	 * {@link LAUNCH_ARG_VALUE_PATTERN} (checked when the value is set).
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
	/** The server needs a value: empty is refused, also when a server is created. */
	required: z.boolean().optional(),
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
	 * Capabilities added back after `--cap-drop ALL` (v3 H2); defaults to
	 * {@link DEFAULT_CONTAINER_CAP_ADD}. Read through {@link gameContainerLimits}.
	 */
	capAdd: z.array(CapabilitySchema).max(32).optional(),
	/** The container's command instead of the image's own (`game-command.ts`). */
	command: ContainerCommandSchema.optional(),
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
	 * `envKey=envValue` only once accepted (see `resolveGameEnv` in `./games-env`).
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
	 * Games of the steam runner (templates of kind `steam`): the launch line,
	 * the program first. An argument may hold `{{KEY}}` of a variable,
	 * `{{PORT_<name>}}`, `{{MEMORY_MB}}` and `{{HEAP_MB}}`. No variable is
	 * then an env of its own: `resolveGameEnv` writes the line into the env
	 * `LAUNCH_ARGS_ENV`, one argument per line, and the runner `exec`s it.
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
	/** What the platform offers (`GameTier`); absent = `full`. See `gameTier`. */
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
		variable.launchLine &&
		(variable.type !== "string" || variable.launchArg || variable.envValues)
	) {
		problems.push("a start command is a string without launchArg or envValues");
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
	return parsed.success ? [] : schemaIssueLines(parsed.error);
}

/** What the template rules need from this file (`./game-template-rules`). */
export const GAME_TEMPLATE_CHECKS: TemplateChecks = {
	defaultCapAdd: DEFAULT_CONTAINER_CAP_ADD,
	defaultPidsLimit: DEFAULT_CONTAINER_PIDS_LIMIT,
	definitionIssues: gameDefinitionIssues,
	isDigestPinnedImage,
};

/** The games defined in code. {@link GAMES} adds the template games. */
export const CORE_GAMES: Record<CoreGameId, GameDefinition> = {
	cs2: {
		configFiles: [
			{ label: "server.cfg", path: "game/csgo/cfg/server.cfg" },
			{
				label: "Competitive overrides",
				path: "game/csgo/cfg/gamemode_competitive_server.cfg",
			},
		],
		consoleInput: true,
		dataMountPath: "/home/steam/cs2-dedicated",
		description:
			"Competitive, casual, deathmatch or workshop maps with full cfg access.",
		docsUrl:
			"https://developer.valvesoftware.com/wiki/Counter-Strike_2/Dedicated_Servers",
		env: { CS2_PORT: "27015", TV_PORT: "27020" },
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 30,
		id: "cs2",
		image:
			"joedwards32/cs2@sha256:87aca875b67bb7c0809827f7416f00f645d0516aff7a3a51bbe8531c0195253f",
		imageTag: "joedwards32/cs2:latest",
		installSizeGb: 60,
		minMemoryMb: 4096,
		name: "Counter-Strike 2",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: true },
			{ name: "sourcetv", port: 27_020, protocol: "udp", public: true },
		],
		query: "a2s",
		quickCommands: CS2_QUICK_COMMANDS,
		recommendedPlan: "blaze",
		shortName: "CS2",
		sourceInfo: { description: "Counter-Strike 2", folder: "csgo" },
		startedPattern: "GC Connection established|Host activate",
		steamAppId: 730,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy CS2",
				key: "CS2_SERVERNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "de_dust2",
				key: "CS2_STARTMAP",
				label: "Start map",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "competitive",
				key: "CS2_GAMEALIAS",
				label: "Game mode",
				options: ["competitive", "casual", "deathmatch", "wingman", "custom"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "10",
				key: "CS2_MAXPLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				generate: "random32",
				key: "CS2_RCONPW",
				label: "RCON password",
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				key: "CS2_PW",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Game Server Login Token (app 730). Without it the server is LAN-only: nobody can join over the internet.",
				key: "SRCDS_TOKEN",
				label: "Steam GSLT",
				requiredForPublicPlay: true,
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop map id loaded on start (overrides Start map). joedwards32/cs2: CS2_HOST_WORKSHOP_MAP.",
				group: "workshop",
				key: "CS2_HOST_WORKSHOP_MAP",
				label: "Workshop map ID",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Steam Workshop collection id to download; switch maps with ds_workshop_listmaps / ds_workshop_changelevel.",
				group: "workshop",
				key: "CS2_HOST_WORKSHOP_COLLECTION",
				label: "Workshop collection ID",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	"minecraft-bedrock": {
		configFiles: [
			{ label: "server.properties", path: "server.properties" },
			{ label: "Allowlist", path: "allowlist.json" },
			{ label: "Permissions", path: "permissions.json" },
		],
		consoleInput: true,
		dataMountPath: "/data",
		description: "Cross-play for console, mobile and Windows players.",
		docsUrl: "https://github.com/itzg/docker-minecraft-bedrock-server",
		env: { TZ: "UTC" },
		eula: MINECRAFT_EULA,
		family: "minecraft-bedrock",
		fileOwner: "1000:1000",
		firstBootMinutes: 5,
		id: "minecraft-bedrock",
		image:
			"itzg/minecraft-bedrock-server@sha256:e090d3863f8eff9f810275006bdb6fdf7961b2d080c26bce48a7abaacab00587",
		imageTag: "itzg/minecraft-bedrock-server:latest",
		installSizeGb: 0.2,
		minMemoryMb: 1024,
		name: "Minecraft: Bedrock Edition",
		ports: [{ name: "game", port: 19_132, protocol: "udp", public: true }],
		query: "none",
		quickCommands: MINECRAFT_BEDROCK_QUICK_COMMANDS,
		recommendedPlan: "spark",
		shortName: "Bedrock",
		startedPattern: "Server started\\.",
		stopCommand: "stop",
		variables: [
			{
				default: "LATEST",
				key: "VERSION",
				label: "Bedrock version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "Alchemy Bedrock",
				key: "SERVER_NAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "survival",
				key: "GAMEMODE",
				label: "Game mode",
				options: ["survival", "creative", "adventure"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "10",
				key: "MAX_PLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Active world in worlds/ (itzg LEVEL_NAME); empty = "Bedrock level". Managed from the Worlds tab.',
				key: "LEVEL_NAME",
				label: "World",
				requiresRestart: true,
				type: "string",
				userEditable: false,
			},
		],
		wakeOnConnect: true,
	},
	"minecraft-java": {
		configFiles: [
			{ label: "server.properties", path: "server.properties" },
			{ label: "Operators", path: "ops.json" },
			{ label: "Whitelist", path: "whitelist.json" },
		],
		consoleInput: true,
		dataMountPath: "/data",
		description:
			"Vanilla, Paper, Fabric, Forge or modpacks. Any version, one click.",
		docsUrl: "https://docker-minecraft-server.readthedocs.io",
		env: {
			CREATE_CONSOLE_IN_PIPE: "true",
			ENABLE_RCON: "true",
			// #118: heap with room for the JVM's own memory under the container limit.
			MEMORY: "{{JAVA_HEAP_MB}}M",
			TZ: "UTC",
		},
		eula: MINECRAFT_EULA,
		family: "minecraft-java",
		fileOwner: "1000:1000",
		firstBootMinutes: 6,
		id: "minecraft-java",
		image:
			"itzg/minecraft-server@sha256:4f89881b79a977bd64c1eb1a432bdd709a6218c024c4d89a1c9251018bab948e",
		imageTag: "itzg/minecraft-server:latest",
		installSizeGb: 1,
		minMemoryMb: 2048,
		name: "Minecraft: Java Edition",
		ports: [
			{ name: "game", port: 25_565, protocol: "tcp", public: true },
			{ name: "rcon", port: 25_575, protocol: "tcp", public: false },
		],
		query: "minecraft",
		quickCommands: MINECRAFT_JAVA_QUICK_COMMANDS,
		recommendedPlan: "ember",
		shortName: "Minecraft",
		startedPattern: String.raw`Done \([\d.]+s\)! For help, type "help"`,
		stopCommand: "stop",
		variables: [
			{
				default: "PAPER",
				key: "TYPE",
				label: "Server type",
				options: [
					"VANILLA",
					"PAPER",
					"PURPUR",
					"FABRIC",
					"FORGE",
					"NEOFORGE",
					"QUILT",
					"MODRINTH",
					"AUTO_CURSEFORGE",
					"FTBA",
				],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "LATEST",
				description: "LATEST, SNAPSHOT or an exact version like 1.21.4",
				key: "VERSION",
				label: "Minecraft version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "An Alchemy server",
				key: "MOTD",
				label: "Message of the day",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "normal",
				key: "DIFFICULTY",
				label: "Difficulty",
				options: ["peaceful", "easy", "normal", "hard"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				default: "20",
				key: "MAX_PLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "true",
				key: "ONLINE_MODE",
				label: "Online mode",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Modrinth modpack slug, project id or page URL (used when Server type is MODRINTH), e.g. "cobblemon-fabric".',
				group: "modpack",
				key: "MODRINTH_MODPACK",
				label: "Modrinth modpack",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Optional modpack version id or number; empty = newest for the Minecraft version.",
				group: "modpack",
				key: "MODRINTH_VERSION",
				label: "Modpack version",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					'CurseForge modpack slug (used when Server type is AUTO_CURSEFORGE), e.g. "all-the-mods-10".',
				group: "modpack",
				key: "CF_SLUG",
				label: "CurseForge modpack",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Optional CurseForge file id; empty = newest.",
				group: "modpack",
				key: "CF_FILE_ID",
				label: "CurseForge file id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Feed The Beast modpack id (used when Server type is FTBA), e.g. 126.",
				group: "modpack",
				key: "FTB_MODPACK_ID",
				label: "FTB modpack id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description: "Optional FTB version id; empty = newest.",
				group: "modpack",
				key: "FTB_MODPACK_VERSION_ID",
				label: "FTB version id",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Active world directory (itzg LEVEL); empty = "world". Managed from the Worlds tab.',
				key: "LEVEL",
				label: "World",
				requiresRestart: true,
				type: "string",
				userEditable: false,
			},
			{
				default: "auto",
				description:
					"Java version the server runs on. auto picks the Java this Minecraft version needs. Applies on the next start.",
				group: "runtime",
				key: "JAVA_RUNTIME",
				label: "Java",
				options: ["auto", "java8", "java16", "java17", "java21", "java25"],
				requiresRestart: true,
				type: "enum",
				userEditable: true,
			},
			{
				// #118: the image picks Aikar's G1 flags, and their large-heap
				// values once the heap reaches 12 GB.
				default: "true",
				description:
					"Aikar's garbage collector flags, sized for this plan's memory (larger-heap values from 12 GB). Leave on unless you set your own below.",
				key: "USE_AIKAR_FLAGS",
				label: "Tuned Java flags",
				requiresRestart: true,
				type: "boolean",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Your own Java flags, added after the tuned ones, e.g. -XX:+UseZGC. The heap size (-Xms, -Xmx) is set from the plan.",
				key: "JVM_OPTS",
				label: "Extra Java flags",
				pattern: String.raw`^(?!.*(?:^| )-Xm[sx])-[\w:+.=%/,-]+(?: -[\w:+.=%/,-]+)*$`,
				patternMessage:
					"Flags start with a dash, separated by single spaces; -Xms and -Xmx are set from the plan.",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	tf2: {
		// Without a terminal it reads no command. `-autoupdate` would start it
		// again after `quit`; the script updates the game on every start anyway.
		command: onTerminal(
			"sed -i s/-autoupdate/-norestart/ entry.sh; exec bash entry.sh"
		),
		configFiles: [
			{ label: "server.cfg", path: "tf/cfg/server.cfg" },
			{ label: "Map cycle", path: "tf/cfg/mapcycle.txt" },
			{ label: "MOTD", path: "tf/cfg/motd.txt" },
		],
		consoleInput: true,
		dataMountPath: "/home/steam/tf-dedicated",
		description: "Dedicated SRCDS with SourceMod-ready file access and RCON.",
		docsUrl: "https://developer.valvesoftware.com/wiki/Source_Dedicated_Server",
		env: { SRCDS_PORT: "27015", SRCDS_TV_PORT: "27020" },
		family: "source",
		fileOwner: "1000:1000",
		firstBootMinutes: 12,
		id: "tf2",
		image:
			"cm2network/tf2@sha256:39c03ecbee022350a13aec49c7948263c00b5a0d5874b72faf0f4193de863e7b",
		imageTag: "cm2network/tf2:latest",
		installSizeGb: 12,
		minMemoryMb: 2048,
		name: "Team Fortress 2",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "rcon", port: 27_015, protocol: "tcp", public: true },
			{ name: "sourcetv", port: 27_020, protocol: "udp", public: true },
		],
		query: "a2s",
		quickCommands: TF2_QUICK_COMMANDS,
		recommendedPlan: "ember",
		shortName: "TF2",
		sourceInfo: { description: "Team Fortress", folder: "tf" },
		startedPattern:
			"VAC secure mode is activated|Connection to Steam servers successful",
		steamAppId: 440,
		stopCommand: "quit",
		variables: [
			{
				default: "Alchemy TF2",
				key: "SRCDS_HOSTNAME",
				label: "Server name",
				requiresRestart: true,
				role: "server-name",
				type: "string",
				userEditable: true,
			},
			{
				default: "ctf_2fort",
				key: "SRCDS_STARTMAP",
				label: "Start map",
				requiresRestart: true,
				type: "string",
				userEditable: true,
			},
			{
				default: "24",
				key: "SRCDS_MAXPLAYERS",
				label: "Max players",
				requiresRestart: true,
				role: "max-players",
				type: "number",
				userEditable: true,
			},
			{
				default: "3",
				key: "SRCDS_REGION",
				requiresRestart: true,
				userEditable: true,
				...SOURCE_REGION_FIELDS,
			},
			{
				default: "",
				generate: "random32",
				key: "SRCDS_RCONPW",
				label: "RCON password",
				requiresRestart: true,
				role: "rcon-password",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				forceEmpty: true,
				key: "SRCDS_PW",
				label: "Join password",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					"Game Server Login Token from steamcommunity.com/dev/managegameservers (app 440)",
				key: "SRCDS_TOKEN",
				label: "Steam GSLT",
				requiresRestart: true,
				role: "gslt",
				type: "secret",
				userEditable: true,
			},
			{
				default: "",
				description:
					'Steam Web API key (steamcommunity.com/dev/apikey), required for Workshop maps. Then set Start map to "workshop/<id>".',
				group: "workshop",
				key: "SRCDS_WORKSHOP_AUTHKEY",
				label: "Workshop API key",
				requiresRestart: true,
				type: "secret",
				userEditable: true,
			},
		],
		wakeOnConnect: true,
	},
	...MORE_GAMES,
};

/**
 * Every game of the registry: the core games, the games with a start script,
 * then the template files (checked and compiled here, so a template that breaks a rule stops the
 * build and the API start; nothing loads half). Lists customers see read
 * `OFFERED_GAME_LIST` of `./game-tier` instead. The recommended plans are
 * the ones on sale (`./plans-v9-switch`).
 */
export const GAMES = withRecommendedPlans<GameId, GameDefinition>({
	...CORE_GAMES,
	...SCRIPTED_GAMES,
	...CUSTOM_GAMES,
	...(compileTemplateFiles(GAME_TEMPLATE_FILES, GAME_TEMPLATE_CHECKS, [
		...Object.keys(CORE_GAMES),
		...Object.keys(SCRIPTED_GAMES),
		...Object.keys(CUSTOM_GAMES),
	]) as Record<TemplateGameId, GameDefinition>),
});

export const GAME_LIST: GameDefinition[] = Object.values(GAMES);

export function getGame(id: string): GameDefinition | undefined {
	return Object.hasOwn(GAMES, id) ? GAMES[id as GameId] : undefined;
}

/** The games that are not core games: the games with a start script, then the templates in file name order. */
export function templateGames(): GameDefinition[] {
	return GAME_LIST.filter((game) => !isCoreGameId(game.id));
}

/**
 * A table with one entry per game: the core entries as written, and for
 * each other game what `forTemplate` gives for its definition.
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
	const keys = new Set<string>(game.launchArgs ? [LAUNCH_ARGS_ENV] : []);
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
