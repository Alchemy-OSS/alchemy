import { z } from "zod";

import { GAME_LIST, type GameId, gameVariableWithRole } from "./games";
import {
	automaticJavaMajor,
	JAVA_RUNTIME_IDS,
	type JavaRuntime,
	javaRuntimeAtLeast,
	javaRuntimeForMajor,
} from "./java-runtime";
import { NOT_RESPONDING_SIGNATURE } from "./unresponsive";

/**
 * v7 P1: crash incidents. When the agent reports the `crashed` power state
 * (or gives up with a crash loop), the control plane stores a
 * `CrashIncident` built from the console scrollback, matched against
 * {@link CRASH_SIGNATURES}, plus the newest crash report file when the
 * agent has the `crash-report` feature. Signature matching runs on the
 * server and needs no AI key; the assistant's `readCrashIncident` tool
 * (`console.read`) only adds an explanation on top.
 *
 *   GET /api/servers/:id/crashes -> CrashIncidentsResponse   [console.read]
 *
 * `GameServerDto.lastCrash` carries a short summary of the newest incident
 * so the panel can show a banner without an extra request.
 */

/** Incidents expire after this many days (TTL index on `at`). */
export const CRASH_INCIDENT_TTL_DAYS = 30;
/** At most this many incidents are kept per server (oldest dropped first). */
export const MAX_CRASH_INCIDENTS_PER_SERVER = 20;
/** Console lines stored with an incident (newest last, secrets redacted). */
export const CRASH_CONSOLE_TAIL_LINES = 200;
/** Max bytes of a crash report excerpt the agent attaches (UTF-8, head of the file). */
export const CRASH_REPORT_MAX_BYTES = 64 * 1024;
/**
 * The agent only attaches a crash report file modified within this window
 * before the crash (an older file belongs to an earlier crash).
 */
export const CRASH_REPORT_MAX_AGE_MS = 5 * 60_000;
/** Directories (relative to the data dir) the agent looks in for crash reports. */
export const CRASH_REPORT_DIRS = ["crash-reports", "."] as const;
/** File names the agent treats as crash reports (newest wins). */
export const CRASH_REPORT_FILE_PATTERN = /^(crash-.+\.txt|hs_err_pid\d+\.log)$/;
/**
 * A second crash within this window with the same signature set updates
 * the previous incident (`occurrences` + 1) instead of adding a new one,
 * so a crash loop is one incident.
 */
export const CRASH_DEDUP_WINDOW_MS = 10 * 60_000;
/** The panel shows the crash banner for this long after `lastCrash.at` (or while crashed). */
export const CRASH_BANNER_WINDOW_MS = 6 * 60 * 60_000;
const PATH_MAX = 4096;

/** What the panel offers next to a matched signature. */
export const CRASH_ACTIONS = [
	/** Upgrade the plan (more memory or disk). */
	"plan",
	/** Version switcher (game / Java version mismatch). */
	"version",
	/** Mods tab (missing or incompatible mod). */
	"mods",
	/** Settings > ports (port already in use). */
	"ports",
	/** File manager / worlds (corrupted world, full disk). */
	"files",
	/** Server settings (EULA, tokens, startup variables). */
	"settings",
] as const;
export const CrashActionSchema = z.enum(CRASH_ACTIONS);
export type CrashAction = z.infer<typeof CrashActionSchema>;

export interface CrashSignature {
	readonly action?: CrashAction;
	readonly advice: string;
	/** Games the signature applies to (`"*"` = every game). */
	readonly games: readonly GameId[] | "*";
	readonly id: string;
	/** Tested per console line (ANSI stripped). */
	readonly pattern: RegExp;
	readonly title: string;
}

const MINECRAFT: readonly GameId[] = ["minecraft-java", "minecraft-bedrock"];
/**
 * Games with a Steam Game Server Login Token variable (TF2, CS2, Garry's
 * Mod). The advice of the Steam signature points at that variable, so it
 * applies only where the game has one.
 */
const STEAM_GSLT_GAMES: readonly GameId[] = GAME_LIST.filter((game) =>
	gameVariableWithRole(game, "gslt")
).map((game) => game.id);

const OOM_PATTERN =
	/java\.lang\.OutOfMemoryError|insufficient memory for the Java Runtime|Out of memory: Killed process|^Killed$|std::bad_alloc/;
const JAVA_VERSION_PATTERN =
	/Unsupported class file major version \d+|UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime|requires Java \d+|Minecraft \S+ requires running the game with Java|AppClassLoader cannot be cast to (?:class )?java\.net\.URLClassLoader/;
const MOD_DEPENDENCY_PATTERN =
	/Missing or unsupported mandatory dependencies|Incompatible mods? (?:set )?found|Mod '[^']+' \([^)]*\) \S+ requires |Could not find required mod|Mod \S+ requires \S+ \S+ or above/;
const MOD_CRASH_PATTERN =
	/Mixin (?:apply|transformation) (?:for|of) .* failed|MixinApplyError|InvalidInjectionException|Caught exception from \S+ \(/;
const PORT_PATTERN =
	/FAILED TO BIND TO PORT|Address already in use|Perhaps a server is already running on that port|Port \d+ (?:is )?(?:already )?in use|Failed to bind to \S+:\d+/i;
const WORLD_PATTERN =
	/Exception reading .*level\.dat|Failed to (?:load|read) level\.dat|Couldn't load chunk|Chunk file at \[[^\]]*\] is in the wrong location|(?:Region file|region file) .* (?:is )?(?:corrupt(?:ed)?|truncated)|Failed to read chunk|Corrupted chunk/;
const EULA_PATTERN =
	/You need to agree to the EULA in order to run the server|Failed to load eula\.txt/;
const DISK_PATTERN = /No space left on device/;
const STEAM_PATTERN =
	/STEAM validation rejected|Steam validation|Could not establish connection to Steam servers|Invalid Game Server Login Token|GSLT|sv_setsteamaccount/i;

/**
 * Known crash causes, most specific first. Add entries freely (each needs
 * a real-log fixture in the shared tests); never reuse or rename an `id`,
 * stored incidents reference it.
 */
export const CRASH_SIGNATURES: readonly CrashSignature[] = [
	{
		action: "plan",
		advice:
			"The game ran out of memory. Upgrade to a plan with more RAM, remove heavy mods or plugins, or lower the view distance.",
		games: "*",
		id: "out-of-memory",
		pattern: OOM_PATTERN,
		title: "Out of memory",
	},
	{
		action: "version",
		advice:
			"The server software or a mod needs a different Java version than this Minecraft version provides. Switch to a matching game version or use a mod build for this version.",
		games: ["minecraft-java"],
		id: "java-version",
		pattern: JAVA_VERSION_PATTERN,
		title: "Wrong Java version",
	},
	{
		action: "mods",
		advice:
			"A mod needs another mod (or a different version of it) that is not installed. Install the missing dependency from the Mods tab or remove the mod that needs it.",
		games: ["minecraft-java"],
		id: "missing-mod-dependency",
		pattern: MOD_DEPENDENCY_PATTERN,
		title: "Missing mod dependency",
	},
	{
		action: "mods",
		advice:
			"A mod crashed while loading. Update or remove the mod named in the log; it may not support this game or loader version.",
		games: ["minecraft-java"],
		id: "mod-load-failure",
		pattern: MOD_CRASH_PATTERN,
		title: "A mod failed to load",
	},
	{
		action: "ports",
		advice:
			"Another process already uses the game port. Check the extra ports in Settings and any plugin that opens its own port.",
		games: "*",
		id: "port-in-use",
		pattern: PORT_PATTERN,
		title: "Port already in use",
	},
	{
		action: "files",
		advice:
			"The world files look damaged. Restore a recent backup, or switch to another world from the Worlds tab.",
		games: MINECRAFT,
		id: "world-corrupted",
		pattern: WORLD_PATTERN,
		title: "Corrupted world data",
	},
	{
		action: "settings",
		advice: "The Minecraft EULA has not been accepted for this server.",
		games: ["minecraft-java"],
		id: "eula-not-accepted",
		pattern: EULA_PATTERN,
		title: "EULA not accepted",
	},
	{
		action: "files",
		advice:
			"The disk is full. Delete old backups, logs or unused worlds, or upgrade to a plan with a larger disk.",
		games: "*",
		id: "disk-full",
		pattern: DISK_PATTERN,
		title: "Disk full",
	},
	{
		action: "settings",
		advice:
			"Steam rejected the server. Check the Game Server Login Token (GSLT) in the startup variables and that it was created for this game's app id.",
		games: STEAM_GSLT_GAMES,
		id: "steam-validation",
		pattern: STEAM_PATTERN,
		title: "Steam validation failed",
	},
];

/** Signature ids, for validation of stored incidents. */
export const CRASH_SIGNATURE_IDS: readonly string[] = CRASH_SIGNATURES.map(
	(signature) => signature.id
);

export function getCrashSignature(id: string): CrashSignature | undefined {
	return (
		CRASH_SIGNATURES.find((signature) => signature.id === id) ??
		// Hung server detection: set by the control plane, not by console lines.
		(id === NOT_RESPONDING_SIGNATURE.id ? NOT_RESPONDING_SIGNATURE : undefined)
	);
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matches ANSI escape sequences
const ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

function appliesTo(signature: CrashSignature, gameId: GameId | undefined) {
	return (
		signature.games === "*" ||
		gameId === undefined ||
		signature.games.includes(gameId)
	);
}

/**
 * Ids of the signatures matching any of `lines`, in {@link CRASH_SIGNATURES}
 * order (most specific first). With `gameId`, signatures for other games
 * are skipped.
 */
export function matchCrashSignatures(
	lines: readonly string[],
	gameId?: GameId
): string[] {
	const stripped = lines.map((line) => line.replace(ANSI_PATTERN, "").trim());
	const matched: string[] = [];
	for (const signature of CRASH_SIGNATURES) {
		if (!appliesTo(signature, gameId)) {
			continue;
		}
		if (stripped.some((line) => signature.pattern.test(line))) {
			matched.push(signature.id);
		}
	}
	return matched;
}

const CRASH_REPORT_SAVED = /This crash report has been saved to:\s*(\S+)/;

/**
 * Path of the crash report Minecraft announced in the console ("This crash
 * report has been saved to: …"), newest first; null when none. Used for
 * agents without the `crash-report` feature.
 */
export function crashReportPathFromLines(
	lines: readonly string[]
): string | null {
	for (const line of [...lines].reverse()) {
		const match = CRASH_REPORT_SAVED.exec(line.replace(ANSI_PATTERN, ""));
		if (match?.[1]) {
			return match[1];
		}
	}
	return null;
}

/**
 * Crash report the agent attaches to the `crashed` state event (feature
 * `crash-report`): newest matching file, read as the game uid, head only.
 * `path` is relative to the data dir.
 */
export const CrashReportSchema = z.object({
	excerpt: z.string().max(CRASH_REPORT_MAX_BYTES),
	path: z.string().max(PATH_MAX),
	/** The file was longer than the excerpt. */
	truncated: z.boolean().default(false),
});
export type CrashReport = z.infer<typeof CrashReportSchema>;

export const CrashIncidentStateSchema = z.enum(["crashed", "crash_loop"]);
export type CrashIncidentState = z.infer<typeof CrashIncidentStateSchema>;

/** A matched signature as sent to clients (title/advice resolved server-side). */
export const CrashSignatureMatchDtoSchema = z.object({
	action: CrashActionSchema.optional(),
	advice: z.string(),
	id: z.string(),
	/**
	 * `java-version` only: the Java runtime to switch to (see
	 * {@link javaSwitchSuggestion}). Absent when unknown or from older APIs.
	 */
	javaRuntime: z.enum(JAVA_RUNTIME_IDS).optional(),
	title: z.string(),
});
export type CrashSignatureMatchDto = z.infer<
	typeof CrashSignatureMatchDtoSchema
>;

export const CrashIncidentDtoSchema = z.object({
	/** First crash of this incident (ISO). */
	at: z.string(),
	consoleTail: z.array(z.string()).max(CRASH_CONSOLE_TAIL_LINES),
	/** Crash report from the agent (`crash-report`), else null. */
	crashReport: CrashReportSchema.nullable(),
	/**
	 * Path of a crash report the console announced (older agents), relative
	 * to the data dir when it is inside it; null when unknown.
	 */
	crashReportPath: z.string().nullable(),
	id: z.string(),
	/** Last crash folded into this incident (ISO). */
	lastAt: z.string(),
	/** Crashes folded into this incident (see {@link CRASH_DEDUP_WINDOW_MS}). */
	occurrences: z.number().int().min(1),
	serverId: z.string(),
	signatures: z.array(CrashSignatureMatchDtoSchema),
	state: CrashIncidentStateSchema,
});
export type CrashIncidentDto = z.infer<typeof CrashIncidentDtoSchema>;

/** GET /api/servers/:id/crashes: newest first, at most {@link MAX_CRASH_INCIDENTS_PER_SERVER}. */
export const CrashIncidentsResponseSchema = z.object({
	incidents: z.array(CrashIncidentDtoSchema),
});
export type CrashIncidentsResponse = z.infer<
	typeof CrashIncidentsResponseSchema
>;

/** `GameServerDto.lastCrash`: summary of the newest incident for the panel banner. */
export const CrashSummaryDtoSchema = z.object({
	action: CrashActionSchema.optional(),
	at: z.string(),
	id: z.string(),
	lastAt: z.string(),
	state: CrashIncidentStateSchema,
	/** Titles of the matched signatures (empty = unknown cause). */
	titles: z.array(z.string()),
});
export type CrashSummaryDto = z.infer<typeof CrashSummaryDtoSchema>;

/** Id of the "Wrong Java version" signature. */
export const JAVA_VERSION_SIGNATURE_ID = "java-version";

/**
 * Resolve signature ids to client DTOs, dropping unknown ids. With
 * `javaSwitch` (from {@link javaSwitchSuggestion}), the `java-version`
 * advice names the Java to switch to.
 */
export function crashSignatureMatches(
	ids: readonly string[],
	options: { javaSwitch?: JavaRuntime | null } = {}
): CrashSignatureMatchDto[] {
	const matches: CrashSignatureMatchDto[] = [];
	for (const id of ids) {
		const signature = getCrashSignature(id);
		if (!signature) {
			continue;
		}
		const java =
			signature.id === JAVA_VERSION_SIGNATURE_ID ? options.javaSwitch : null;
		matches.push({
			action: signature.action,
			advice: java ? javaSwitchAdvice(java) : signature.advice,
			id: signature.id,
			...(java ? { javaRuntime: java.id } : {}),
			title: signature.title,
		});
	}
	return matches;
}

/** `java-version` advice when the Java to switch to is known. */
export function javaSwitchAdvice(runtime: Pick<JavaRuntime, "label">): string {
	return `This server needs ${runtime.label}. Switch to ${runtime.label} in Settings, then start the server again.`;
}

/** Class file major version minus this is the Java version (52 = Java 8, 65 = Java 21). */
const CLASS_FILE_JAVA_OFFSET = 44;
/** The game needs a newer Java: "...more recent version of the Java Runtime (class file version 65.0)...". */
const NEWER_CLASS_FILE =
	/compiled by a more recent version of the Java Runtime \(class file version (\d+)/;
/** The game or a mod names the Java it needs: "requires Java 17", "with Java 21". */
const NAMED_JAVA =
	/(?:requires|requiring|needs) (?:running the game with )?Java (\d+)/i;
/**
 * The Java is too new for the loader ("Unsupported class file major
 * version 65" from an old ASM) or a bare UnsupportedClassVersionError:
 * the Java of the Minecraft version is the fix.
 */
const VERSION_JAVA =
	/Unsupported class file major version \d+|UnsupportedClassVersionError/;
/** itzg docs: this ClassCastException means the server needs Java 8. */
const NEEDS_JAVA_8 =
	/AppClassLoader cannot be cast to (?:class )?java\.net\.URLClassLoader/;

/**
 * The Java a line asks for. `minimum`: the line names the lowest Java that
 * works (class file version, "requires Java N"), so only a newer Java than
 * the one in use is a fix.
 */
function suggestedMajor(
	line: string,
	server: { type: string; version: string }
): { major: number | null; minimum: boolean } | null {
	const newer = NEWER_CLASS_FILE.exec(line);
	if (newer?.[1]) {
		return {
			major: Number(newer[1]) - CLASS_FILE_JAVA_OFFSET,
			minimum: true,
		};
	}
	const named = NAMED_JAVA.exec(line);
	if (named?.[1]) {
		return { major: Number(named[1]), minimum: true };
	}
	if (NEEDS_JAVA_8.test(line)) {
		return { major: 8, minimum: false };
	}
	if (VERSION_JAVA.test(line)) {
		return { major: automaticJavaMajor(server), minimum: false };
	}
	return null;
}

/**
 * The Java runtime a `java-version` crash asks for, read from the console
 * lines (and crash report lines): the class file version or Java the log
 * names, rounded up to an offered runtime; else the Java Mojang lists for
 * the configured version. Null when unknown, when it is the Java the
 * server already runs (`currentMajor`), and, for a class file version or a
 * named Java (both minimums), when it is not newer than that Java.
 */
export function javaSwitchSuggestion(
	lines: readonly string[],
	server: { currentMajor: number; type: string; version: string }
): JavaRuntime | null {
	for (const raw of lines) {
		const line = raw.replace(ANSI_PATTERN, "");
		if (!JAVA_VERSION_PATTERN.test(line)) {
			continue;
		}
		const suggestion = suggestedMajor(line, server);
		const major = suggestion?.major ?? null;
		if (major === null || !Number.isFinite(major) || major < 1) {
			continue;
		}
		const runtime = javaRuntimeForMajor(major) ?? javaRuntimeAtLeast(major);
		if (!runtime) {
			continue;
		}
		const fixes = suggestion?.minimum
			? runtime.major > server.currentMajor
			: runtime.major !== server.currentMajor;
		if (fixes) {
			return runtime;
		}
	}
	return null;
}

/**
 * Notification text suffix naming the cause(s), e.g. " (likely cause: Out
 * of memory)"; empty when nothing matched. The server appends it to the
 * `server.crashed` / `server.crash_loop` message.
 */
export function crashCauseSuffix(ids: readonly string[]): string {
	const titles = crashSignatureMatches(ids).map((match) => match.title);
	return titles.length > 0 ? ` (likely cause: ${titles.join(", ")})` : "";
}

/** Prefilled assistant prompt for "Explain with assistant" (names the incident id). */
export function explainCrashPrompt(incidentId: string): string {
	return `My server crashed. Read crash incident ${incidentId} with readCrashIncident, explain the most likely cause in plain words and tell me how to fix it.`;
}
