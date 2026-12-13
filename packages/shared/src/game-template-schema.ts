import { z } from "zod";

import { LAUNCH_ARG_MAX_CHARS, MAX_LAUNCH_ARGS } from "./game-template-launch";
import { PlanIdSchema } from "./plans";

/**
 * The schema of a game template: one JSON file per game
 * (`templates/<id>.json`) that compiles to a `GameDefinition`, so a game
 * can be added as data. The rules a schema cannot express are in
 * `./game-template-rules`, the compile step in `./game-template-compile`.
 *
 * Two runtime kinds:
 *
 * - `image`: a community image that installs the game itself (what the 12
 *   core games use).
 * - `steam`: our own runner image downloads the dedicated server with
 *   SteamCMD (anonymous login) into the data folder and starts `launch`
 *   (see `./game-template-launch`). `platform: "windows"` downloads the
 *   Windows build and starts it under Wine (the wine runner image).
 *
 * A template has no field for a script, a privileged flag, host
 * networking, a device or a capability to add: every object is strict, so
 * an unknown key fails the template.
 */

/** Most public ports a template may open. */
export const MAX_TEMPLATE_PUBLIC_PORTS = 8;
/** Lowest port a template may use (no privileged port). */
export const TEMPLATE_PORT_MIN = 1024;

/** Licences an imported template may come from (SPDX ids). */
export const ALLOWED_TEMPLATE_LICENCES = ["MIT"] as const;

/** A game id: lower-case letters, digits and single hyphens. */
export const GAME_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Longest game id. */
export const GAME_ID_MAX_CHARS = 24;

/**
 * The tiers a template may declare (`GameTierSchema` of `./games`, which
 * this file cannot import at run time: `./games` compiles the templates).
 */
const TEMPLATE_TIERS = ["full", "community"] as const;

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PORT_NAME = /^[a-z][a-z0-9_]{0,23}$/;
const FILE_OWNER = /^\d{1,5}:\d{1,5}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const BETA_BRANCH = /^[A-Za-z0-9_.-]{1,64}$/;
/** A mod folder of a multi-game app (HLDS `tfc`, `dod`): lower case, digits and _. */
const STEAM_MOD = /^[a-z0-9_]{1,32}$/;
const HTTPS_URL = /^https:\/\//;
const SOURCE_FOLDER = /^[a-z0-9_]+$/;
/** One printable line: no control character. */
const SINGLE_LINE = /^[^\p{Cc}]*$/u;
/** A path relative to the data folder; no segment starts with a dot. */
const RELATIVE_PATH =
	/^[A-Za-z0-9_+-][A-Za-z0-9_.+ -]*(?:\/[A-Za-z0-9_+-][A-Za-z0-9_.+ -]*)*$/;
/** Same as {@link RELATIVE_PATH} without spaces (it goes into an env the runner reads). */
const WORKDIR =
	/^[A-Za-z0-9_+-][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_+-][A-Za-z0-9_.+-]*)*$/;

const text = (max: number) => z.string().min(1).max(max).regex(SINGLE_LINE);

const TemplatePortSchema = z.strictObject({
	name: z.string().regex(PORT_NAME),
	port: z.number().int().min(TEMPLATE_PORT_MIN).max(65_535),
	protocol: z.enum(["tcp", "udp"]),
	/** Whether the port is opened on the Firewall. False: loopback of the VM only. */
	public: z.boolean(),
});

const TemplateVariableSchema = z.strictObject({
	default: z.string().max(1024).regex(SINGLE_LINE),
	description: text(500).optional(),
	envValues: z.record(z.string(), z.string().regex(SINGLE_LINE)).optional(),
	forceEmpty: z.boolean().optional(),
	generate: z.enum(["random32"]).optional(),
	integer: z.boolean().optional(),
	key: z.string().max(64).regex(ENV_KEY),
	label: text(80),
	max: z.number().optional(),
	min: z.number().optional(),
	minLength: z.number().int().min(1).optional(),
	options: z.array(z.string().regex(SINGLE_LINE)).max(64).optional(),
	pattern: z.string().max(500).optional(),
	patternMessage: text(200).optional(),
	requiredForPublicPlay: z.boolean().optional(),
	role: z
		.enum(["gslt", "max-players", "rcon-password", "server-name"])
		.optional(),
	type: z.enum(["string", "number", "boolean", "enum", "secret"]),
	userEditable: z.boolean().optional(),
});

const TemplateEnvSchema = z.record(
	z.string().max(64).regex(ENV_KEY),
	z.string().max(256).regex(SINGLE_LINE)
);

const ImageRuntimeSchema = z.strictObject({
	/** May only take away from the default list (see the rules). */
	capAdd: z.array(z.string()).max(32).optional(),
	dataMountPath: z.string().min(2).max(255),
	env: TemplateEnvSchema.optional(),
	extraMounts: z
		.array(z.strictObject({ source: z.string(), target: z.string() }))
		.optional(),
	fileOwner: z.string().regex(FILE_OWNER),
	/** Digest pinned (`repo@sha256:...`, see the rules). */
	image: z.string().max(255),
	imageTag: z.string().max(255),
	kind: z.literal("image"),
	/** At most the default (see the rules). */
	pidsLimit: z.number().int().min(64).optional(),
});

const SteamRuntimeSchema = z.strictObject({
	/** Steam app id of the dedicated server (what SteamCMD downloads). */
	appId: z.number().int().min(1).max(4_294_967_295),
	/** Beta branch to install, or null for the default branch. */
	beta: z.string().regex(BETA_BRANCH).nullable().optional(),
	/**
	 * `true` for a Linux server that does not start without a display (Unity
	 * servers): the runner gives it a virtual one (Xvfb). Windows servers
	 * always have one.
	 */
	display: z.boolean().optional(),
	/** Fixed env of the game process (`LD_LIBRARY_PATH`). Never a customer value. */
	env: TemplateEnvSchema.optional(),
	kind: z.literal("steam"),
	/** The launch line as a list of arguments (see `launchArgsProblems`). */
	launch: z
		.array(z.string().min(1).max(LAUNCH_ARG_MAX_CHARS))
		.min(1)
		.max(MAX_LAUNCH_ARGS),
	/**
	 * Mod of the app to download, for apps that hold several games (the
	 * Half-Life Dedicated Server, app 90: `tfc`, `dod`, `czero`, `gearbox`).
	 * SteamCMD gets `+app_set_config <appId> mod <mod>` before the download.
	 */
	mod: z.string().regex(STEAM_MOD).optional(),
	/**
	 * Which build SteamCMD downloads. `windows` runs in the wine runner
	 * image (for servers without a Linux build). Absent = `linux`.
	 */
	platform: z.enum(["linux", "windows"]).optional(),
	/** Folder inside the data folder the game is started from. */
	workdir: z.string().max(128).regex(WORKDIR).optional(),
});

const TemplateStopSchema = z.union([
	/** A console command written to the game's stdin. */
	z.strictObject({ command: text(64) }),
	/** No command: the game gets this signal and the stop grace to save. */
	z.strictObject({ signal: z.enum(["TERM", "INT"]) }),
]);

const TemplateSourceSchema = z.discriminatedUnion("kind", [
	/** Imported from a third-party repository (an egg). */
	z.strictObject({
		commit: z.string().regex(COMMIT),
		copyright: text(200),
		kind: z.literal("import"),
		licence: z.string().min(1).max(40),
		path: z.string().max(255).regex(RELATIVE_PATH),
		repo: z.string().max(255).regex(HTTPS_URL),
	}),
	/** Written by us from the documentation named in `references`. */
	z.strictObject({
		kind: z.literal("own"),
		references: z.array(z.string().max(500).regex(HTTPS_URL)).min(1).max(16),
	}),
]);

export const GameTemplateSchema = z.strictObject({
	configFiles: z
		.array(
			z.strictObject({
				label: text(60),
				path: z.string().max(255).regex(RELATIVE_PATH),
			})
		)
		.max(16),
	/** Whether the game reads console commands from stdin. */
	consoleInput: z.boolean(),
	description: text(300),
	docsUrl: z.string().max(500).regex(HTTPS_URL).optional(),
	eula: z
		.strictObject({
			envKey: z.string().regex(ENV_KEY),
			envValue: text(64),
			name: text(120),
			url: z.string().max(500).regex(HTTPS_URL),
		})
		.optional(),
	family: z.enum(["minecraft-java", "minecraft-bedrock", "source", "generic"]),
	firstBootMinutes: z.number().int().min(1).max(240),
	id: z.string().min(2).max(GAME_ID_MAX_CHARS).regex(GAME_ID_PATTERN),
	installSizeGb: z.number().positive().max(500),
	joinHint: text(300).optional(),
	minMemoryMb: z.number().int().min(256).max(262_144),
	name: text(60),
	ports: z.array(TemplatePortSchema).min(1).max(16),
	query: z.enum(["minecraft", "a2s", "none"]),
	queryPort: z.number().int().min(TEMPLATE_PORT_MIN).max(65_535).optional(),
	recommendedPlan: PlanIdSchema,
	runtime: z.discriminatedUnion("kind", [
		ImageRuntimeSchema,
		SteamRuntimeSchema,
	]),
	shortName: text(24),
	/** Where the template came from. The notices file is generated from it. */
	source: TemplateSourceSchema,
	sourceInfo: z
		.strictObject({
			description: text(64),
			folder: z.string().regex(SOURCE_FOLDER),
		})
		.optional(),
	startedPattern: z.string().min(1).max(500).regex(SINGLE_LINE),
	/** Steam app id of the game client (not of the dedicated server). */
	steamAppId: z.number().int().min(1).optional(),
	stop: TemplateStopSchema,
	stopTimeoutSeconds: z.number().int().min(1).max(150).optional(),
	tier: z.enum(TEMPLATE_TIERS),
	variables: z.array(TemplateVariableSchema).max(40),
});
export type GameTemplate = z.infer<typeof GameTemplateSchema>;
export type GameTemplateSource = GameTemplate["source"];
export type GameTemplateRuntime = GameTemplate["runtime"];
export type ImageRuntime = Extract<GameTemplateRuntime, { kind: "image" }>;
export type SteamRuntime = Extract<GameTemplateRuntime, { kind: "steam" }>;

/** The issues of a failed parse, one line each, prefixed with their path. */
export function schemaIssueLines(error: z.ZodError): string[] {
	return error.issues.map((issue) => {
		const path = issue.path.map(String).join(".");
		return path === "" ? issue.message : `${path}: ${issue.message}`;
	});
}
