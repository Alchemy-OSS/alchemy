import { z } from "zod";

/**
 * What backups leave out (Pterodactyl parity, row 6). Each server has a list
 * of presets plus up to {@link BACKUP_EXCLUDE_MAX_PATTERNS} own patterns.
 * The agent (feature "backup-exclude") keeps the list on the server's Volume
 * next to the archives and applies it to every backup it makes (manual,
 * schedule, safety and automatic backups alike):
 *
 *   GET /api/servers/:id/backups/exclude                     -> BackupExcludeResponse [backups]
 *   PUT /api/servers/:id/backups/exclude  BackupExcludeSettings -> BackupExcludeResponse [backups]
 *
 * Pattern rules (like a .gitignore file, without `!`):
 * - paths are relative to the server's main folder and use `/`;
 * - `*` matches any characters except `/`, `?` one character except `/`,
 *   `**` as a whole part matches any number of folders;
 * - a pattern without a `/` matches a file or folder name anywhere; a
 *   pattern with a `/` (or starting with `/`) matches from the main folder;
 * - a trailing `/` is ignored; leaving out a folder leaves out all of it.
 *
 * Presets never leave out world files: a preset match is ignored for paths
 * that look like world data ({@link isWorldDataPath}) and for world folders
 * the agent finds on disk ({@link ExcludeContext.worldRoots}). Own patterns
 * are the owner's choice and are not guarded.
 *
 * Restores never delete files that backups leave out: the agent moves the
 * current ones back after unpacking when the backup does not have them.
 */

/** Own patterns per server. */
export const BACKUP_EXCLUDE_MAX_PATTERNS = 50;
/** Max length of one pattern. */
export const BACKUP_EXCLUDE_PATTERN_MAX_CHARS = 200;

export const BACKUP_EXCLUDE_PRESET_IDS = [
	"logs",
	"crash-reports",
	"map-tiles",
	"caches",
] as const;
export const BackupExcludePresetIdSchema = z.enum(BACKUP_EXCLUDE_PRESET_IDS);
export type BackupExcludePresetId = z.infer<typeof BackupExcludePresetIdSchema>;

export interface BackupExcludePreset {
	/** Plain words for the panel. */
	description: string;
	id: BackupExcludePresetId;
	label: string;
	patterns: readonly string[];
	/**
	 * The agent may skip these folders without looking inside (`find
	 * -prune`), so huge folders are not walked. Only for folders whose
	 * content is never world data (rendered map images).
	 */
	prune?: true;
}

export const BACKUP_EXCLUDE_PRESETS: readonly BackupExcludePreset[] = [
	{
		description: "Every folder named logs, such as the game's own logs folder.",
		id: "logs",
		label: "Logs",
		patterns: ["logs"],
	},
	{
		// The same files `crashes.ts` reads (CRASH_REPORT_DIRS, CRASH_REPORT_FILE_PATTERN).
		description: "Crash reports and Java crash files (hs_err_pid).",
		id: "crash-reports",
		label: "Crash reports",
		patterns: ["crash-reports", "hs_err_pid*.log"],
	},
	{
		// Dynmap: `tilespath: web/tiles` in its configuration.txt, data folder
		// `plugins/dynmap` (Bukkit) or `dynmap` (Fabric/Forge, DynmapPlugin
		// `new File("dynmap")`). BlueMap: maps in `./bluemap/web/maps/` (wiki,
		// Installation). Both draw the tiles again from the world.
		description:
			"Rendered web map images. The map plugin draws them again from the world.",
		id: "map-tiles",
		label: "Map tiles (Dynmap, BlueMap)",
		patterns: [
			"/plugins/dynmap/web/tiles",
			"/dynmap/web/tiles",
			"/bluemap/web/maps",
		],
		prune: true,
	},
	{
		// Paperclip writes downloads to `<server>/cache` (DownloadContext
		// `outputDir.resolve("cache")`); Fabric Loader keeps remapped and
		// processed mods in `<game dir>/.fabric` (CACHE_DIR_NAME).
		description:
			"Files the server downloads or builds again when it starts (Paper and Fabric caches).",
		id: "caches",
		label: "Caches",
		patterns: ["/cache", "/.fabric"],
	},
];

/** Presets on for a brand new server. */
export const DEFAULT_BACKUP_EXCLUDE_PRESETS: readonly BackupExcludePresetId[] =
	["logs", "crash-reports"];

const FIRST_PRINTABLE = 0x20;
const DELETE_CHAR = 0x7f;
const SLASHES = /\/{2,}/g;
const LEADING_DOT_SLASH = /^(?:\.\/)+/;
const TRAILING_SLASHES = /\/+$/;
const ONLY_STARS_AND_SLASHES = /^[*/]*$/;
const LEADING_SLASH = /^\//;
const FIND_SPECIAL = /[*?[\]\\]/;
const REGEX_SPECIAL = /[.+^${}()|[\]\\]/;

/** Trim, collapse `//`, drop a leading `./` and trailing slashes. */
export function normalizeExcludePattern(raw: string): string {
	const trimmed = raw.trim().replace(SLASHES, "/");
	const leadingSlash = trimmed.startsWith("/");
	const body = (leadingSlash ? trimmed.slice(1) : trimmed)
		.replace(LEADING_DOT_SLASH, "")
		.replace(TRAILING_SLASHES, "");
	return leadingSlash ? `/${body}` : body;
}

function hasControlChar(text: string): boolean {
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code < FIRST_PRINTABLE || code === DELETE_CHAR) {
			return true;
		}
	}
	return false;
}

/** Why a (normalized) pattern is refused, in plain words; null when it is fine. */
export function excludePatternProblem(pattern: string): string | null {
	if (pattern === "" || pattern === "/") {
		return "The pattern is empty";
	}
	if (pattern.length > BACKUP_EXCLUDE_PATTERN_MAX_CHARS) {
		return `Patterns can be at most ${BACKUP_EXCLUDE_PATTERN_MAX_CHARS} characters long`;
	}
	if (hasControlChar(pattern)) {
		return "The pattern contains a control character";
	}
	if (pattern.includes("\\")) {
		return "Use / between folders, not \\";
	}
	if (pattern.startsWith("!")) {
		return "Patterns starting with ! are not supported";
	}
	const parts = pattern.replace(LEADING_SLASH, "").split("/");
	if (parts.some((part) => part === "." || part === "..")) {
		return "Patterns cannot use . or .. as a folder";
	}
	if (ONLY_STARS_AND_SLASHES.test(pattern)) {
		return "This pattern would leave out everything";
	}
	return null;
}

export const BackupExcludePatternSchema = z
	.string()
	.max(BACKUP_EXCLUDE_PATTERN_MAX_CHARS * 2)
	.transform(normalizeExcludePattern)
	.superRefine((pattern, ctx) => {
		const problem = excludePatternProblem(pattern);
		if (problem) {
			ctx.addIssue({ code: "custom", message: `${problem}: "${pattern}"` });
		}
	});

/** The per-server list (agent file, RPC and REST body). */
export const BackupExcludeSettingsSchema = z
	.object({
		patterns: z
			.array(BackupExcludePatternSchema)
			.max(BACKUP_EXCLUDE_MAX_PATTERNS)
			.default([]),
		presets: z
			.array(BackupExcludePresetIdSchema)
			.max(BACKUP_EXCLUDE_PRESET_IDS.length)
			.default([]),
	})
	.transform(({ patterns, presets }) => ({
		patterns: [...new Set(patterns)],
		presets: BACKUP_EXCLUDE_PRESET_IDS.filter((id) => presets.includes(id)),
	}));
export type BackupExcludeSettings = z.output<
	typeof BackupExcludeSettingsSchema
>;
export type BackupExcludeSettingsInput = z.input<
	typeof BackupExcludeSettingsSchema
>;

/** `backup.getExclude` / `backup.setExclude` result and the REST answer. */
export const BackupExcludeResponseSchema = z.object({
	settings: BackupExcludeSettingsSchema,
});
export type BackupExcludeResponse = z.output<
	typeof BackupExcludeResponseSchema
>;

/** `backup.setExclude` params and the PUT body. */
export const SetBackupExcludeInputSchema = BackupExcludeSettingsSchema;

export const EMPTY_BACKUP_EXCLUDE: BackupExcludeSettings = {
	patterns: [],
	presets: [],
};

export function defaultBackupExclude(): BackupExcludeSettings {
	return { patterns: [], presets: [...DEFAULT_BACKUP_EXCLUDE_PRESETS] };
}

/** Both lists together (restore keeps what either one leaves out). */
export function mergeBackupExclude(
	a: BackupExcludeSettings,
	b: BackupExcludeSettings
): BackupExcludeSettings {
	return {
		patterns: [...new Set([...a.patterns, ...b.patterns])],
		presets: BACKUP_EXCLUDE_PRESET_IDS.filter(
			(id) => a.presets.includes(id) || b.presets.includes(id)
		),
	};
}

export function isBackupExcludeEmpty(settings: BackupExcludeSettings): boolean {
	return settings.patterns.length === 0 && settings.presets.length === 0;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export interface CompiledExcludePattern {
	/** Matches the whole relative path (true) or only the last name (false). */
	anchored: boolean;
	/** The pattern without wildcards (and without `[`, `]`), else null. */
	literal: string | null;
	regex: RegExp;
	source: string;
}

/**
 * `**` at `i`: a whole part matches any number of folders (`**` at the end
 * matches everything inside, `**` followed by `/` zero or more folders);
 * inside a name it is the same as `*`. Returns the regex and the next index.
 */
function doubleStar(glob: string, i: number): [string, number] {
	const atStart = i === 0 || glob[i - 1] === "/";
	const end = i + 2;
	if (atStart && end === glob.length) {
		return [".*", end];
	}
	if (atStart && glob[end] === "/") {
		return ["(?:.*/)?", end + 1];
	}
	return ["[^/]*", end];
}

function globToRegexSource(glob: string): string {
	let out = "";
	let i = 0;
	while (i < glob.length) {
		const char = glob[i] as string;
		if (char === "*" && glob[i + 1] === "*") {
			const [source, next] = doubleStar(glob, i);
			out += source;
			i = next;
			continue;
		}
		if (char === "*") {
			out += "[^/]*";
		} else if (char === "?") {
			out += "[^/]";
		} else if (REGEX_SPECIAL.test(char)) {
			out += `\\${char}`;
		} else {
			out += char;
		}
		i += 1;
	}
	return out;
}

/** Compile one normalized pattern. */
export function compileExcludePattern(pattern: string): CompiledExcludePattern {
	const leadingSlash = pattern.startsWith("/");
	const body = leadingSlash ? pattern.slice(1) : pattern;
	return {
		anchored: leadingSlash || body.includes("/"),
		literal: FIND_SPECIAL.test(body) ? null : body,
		regex: new RegExp(`^(?:${globToRegexSource(body)})$`),
		source: pattern,
	};
}

function baseName(rel: string): string {
	const slash = rel.lastIndexOf("/");
	return slash === -1 ? rel : rel.slice(slash + 1);
}

/** Whether `compiled` matches `rel` itself (not its folders). */
export function excludePatternMatches(
	compiled: CompiledExcludePattern,
	rel: string
): boolean {
	return compiled.regex.test(compiled.anchored ? rel : baseName(rel));
}

/** Folder names that only hold world data (Minecraft Java and Bedrock). */
const WORLD_DIR_NAMES = new Set([
	"region",
	"entities",
	"poi",
	"playerdata",
	"DIM-1",
	"DIM1",
	"db",
]);
/** File names that are world data. */
const WORLD_FILE_NAMES = new Set([
	"level.dat",
	"level.dat_old",
	"levelname.txt",
]);
/** Region files (Anvil / McRegion) and Bedrock LevelDB tables. */
const WORLD_FILE_EXTENSION = /\.(?:mca|mcr|ldb)$/;

/**
 * Whether a relative path looks like world data by its names: a
 * `level.dat`, a region or LevelDB file, or anything below a folder such as
 * `region`, `playerdata`, `DIM-1` or Bedrock's `db` (whose `*.log` files are
 * LevelDB journals, not logs). Presets never leave these out.
 */
export function isWorldDataPath(rel: string): boolean {
	const parts = rel.split("/");
	const last = parts.at(-1) ?? "";
	return (
		WORLD_FILE_NAMES.has(last) ||
		WORLD_FILE_EXTENSION.test(last) ||
		parts.some((part) => WORLD_DIR_NAMES.has(part))
	);
}

export interface ExcludeContext {
	/**
	 * World folders found on disk (relative paths). A preset never leaves out
	 * one of them, anything inside one, or a folder that holds one.
	 */
	worldRoots?: readonly string[];
}

/**
 * How a path is treated: `own` = left out by an own pattern (everything
 * inside too), `preset` = left out by a preset (except world data inside),
 * `none` = kept.
 */
export type ExcludeDecision = "none" | "own" | "preset";

function parentOf(rel: string): string {
	const slash = rel.lastIndexOf("/");
	return slash === -1 ? "" : rel.slice(0, slash);
}

/** Applies a {@link BackupExcludeSettings} list to relative paths. */
export class BackupExcludeMatcher {
	readonly own: readonly CompiledExcludePattern[];
	readonly preset: readonly CompiledExcludePattern[];
	/** Anchored literal folders the agent may prune in `find` without looking inside. */
	readonly prunable: readonly CompiledExcludePattern[];
	private readonly worldRoots: readonly string[];

	constructor(settings: BackupExcludeSettings, context: ExcludeContext = {}) {
		this.worldRoots = context.worldRoots ?? [];
		this.own = settings.patterns
			.filter((pattern) => excludePatternProblem(pattern) === null)
			.map(compileExcludePattern);
		const presets = BACKUP_EXCLUDE_PRESETS.filter((preset) =>
			settings.presets.includes(preset.id)
		);
		this.preset = presets.flatMap((preset) =>
			preset.patterns.map(compileExcludePattern)
		);
		this.prunable = presets
			.filter((preset) => preset.prune)
			.flatMap((preset) => preset.patterns.map(compileExcludePattern))
			.filter(
				(compiled) =>
					compiled.anchored &&
					compiled.literal !== null &&
					!this.touchesWorld(compiled.literal)
			);
	}

	get empty(): boolean {
		return this.own.length === 0 && this.preset.length === 0;
	}

	/** `rel` is a world folder, inside one, or holds one. */
	touchesWorld(rel: string): boolean {
		return this.worldRoots.some(
			(root) =>
				rel === root || rel.startsWith(`${root}/`) || root.startsWith(`${rel}/`)
		);
	}

	/** Decision for `rel` given the decision of its folder. */
	step(rel: string, parent: ExcludeDecision): ExcludeDecision {
		if (
			parent === "own" ||
			this.own.some((p) => excludePatternMatches(p, rel))
		) {
			return "own";
		}
		if (parent === "preset") {
			return "preset";
		}
		if (
			this.preset.some((p) => excludePatternMatches(p, rel)) &&
			!this.touchesWorld(rel)
		) {
			return "preset";
		}
		return "none";
	}

	/** Decision for `rel`, walking its folders from the top. */
	decision(rel: string): ExcludeDecision {
		let decision: ExcludeDecision = "none";
		let at = 0;
		while (decision !== "own") {
			const slash = rel.indexOf("/", at);
			const prefix = slash === -1 ? rel : rel.slice(0, slash);
			decision = this.step(prefix, decision);
			if (slash === -1) {
				break;
			}
			at = slash + 1;
		}
		return decision;
	}

	/** Whether a path with this decision stays out of the archive. */
	leavesOut(rel: string, decision: ExcludeDecision): boolean {
		return (
			decision === "own" || (decision === "preset" && !isWorldDataPath(rel))
		);
	}

	/** Whether backups leave `rel` out. */
	excludes(rel: string): boolean {
		return this.leavesOut(rel, this.decision(rel));
	}

	/** The parent's decision, for callers that walk a tree top down. */
	parentDecision(rel: string): ExcludeDecision {
		const parent = parentOf(rel);
		return parent === "" ? "none" : this.decision(parent);
	}
}

/** Sample world paths for the panel warning about own patterns. */
const SAMPLE_WORLD_PATHS = [
	"world",
	"world/level.dat",
	"world/region/r.0.0.mca",
	"world/playerdata/0.dat",
	"world/DIM-1/region/r.0.0.mca",
	"world_nether/DIM-1/region/r.0.0.mca",
	"world_the_end/DIM1/region/r.0.0.mca",
	"worlds/Bedrock level/level.dat",
	"worlds/Bedrock level/db/000001.ldb",
	"worlds/Bedrock level/db/000002.log",
] as const;

/** Whether an own pattern would also leave out usual world files (panel warning). */
export function excludePatternTouchesWorld(pattern: string): boolean {
	if (excludePatternProblem(pattern) !== null) {
		return false;
	}
	const matcher = new BackupExcludeMatcher({
		patterns: [pattern],
		presets: [],
	});
	return SAMPLE_WORLD_PATHS.some((rel) => matcher.excludes(rel));
}

/**
 * The panel's text box: one pattern per line, blank lines and lines
 * starting with `#` ignored. Returns the normalized patterns (duplicates
 * removed) and a plain-words problem per refused line.
 */
export function parseExcludePatternLines(text: string): {
	patterns: string[];
	problems: string[];
} {
	const patterns: string[] = [];
	const problems: string[] = [];
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith("#")) {
			continue;
		}
		const pattern = normalizeExcludePattern(trimmed);
		const problem = excludePatternProblem(pattern);
		if (problem) {
			problems.push(`${problem}: "${trimmed}"`);
		} else if (!patterns.includes(pattern)) {
			patterns.push(pattern);
		}
	}
	if (patterns.length > BACKUP_EXCLUDE_MAX_PATTERNS) {
		problems.push(
			`At most ${BACKUP_EXCLUDE_MAX_PATTERNS} patterns (you have ${patterns.length})`
		);
	}
	return { patterns, problems };
}
