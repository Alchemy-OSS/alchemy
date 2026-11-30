import { z } from "zod";

import type { GameId } from "./games";

/**
 * Plugins for the Source games (Mods tab).
 *
 * - Team Fortress 2 and Left 4 Dead 2 run SourceMod on Metamod:Source.
 * - Counter-Strike 2 runs CounterStrikeSharp on Metamod:Source 2 (SourceMod
 *   does not support CS2).
 * - Garry's Mod has no plugin framework: its add-ons are Lua scripts from
 *   the Steam Workshop (the `workshop` variable group in games.ts).
 *
 * The control plane resolves every download itself and checks it with
 * {@link isAllowedSourceModUrl}; a client never sends a URL. The agent
 * downloads the archive with `fs.pull` onto the VM, unpacks it with
 * `fs.extract` into a staging folder inside the data root and the control
 * plane then moves the files into place, so config files a customer edited
 * are never overwritten.
 *
 * Nothing here is made or checked by Alchemy: the frameworks come from
 * AlliedModders and the CounterStrikeSharp project, the catalog entries
 * from their authors' GitHub releases.
 */

export const ModFrameworkSchema = z.enum(["sourcemod", "counterstrikesharp"]);
export type ModFramework = z.infer<typeof ModFrameworkSchema>;

/** Join path segments relative to the data root, skipping empty ones. */
export function joinRel(...parts: string[]): string {
	return parts.filter((part) => part.length > 0).join("/");
}

export const SourceModTargetSchema = z.object({
	/** The game's `addons` folder, relative to the data root ("" = the data root itself). */
	addonsDir: z.string(),
	/** Folder that holds disabled plugins. */
	disabledDir: z.string(),
	framework: ModFrameworkSchema,
	/** The framework's own folder inside `addonsDir`. */
	frameworkDir: z.string(),
	/**
	 * The game folder (holds `cfg`, `maps`, `addons`), relative to the data
	 * root. Null when only the addons folder is on the data volume, so
	 * files for `cfg` or `maps` cannot be installed.
	 */
	gameDir: z.string().nullable(),
	pluginsDir: z.string(),
});
export type SourceModTarget = z.infer<typeof SourceModTargetSchema>;

const FRAMEWORK_FOLDER: Record<ModFramework, string> = {
	counterstrikesharp: "counterstrikesharp",
	sourcemod: "sourcemod",
};

export const FRAMEWORK_NAMES: Record<ModFramework, string> = {
	counterstrikesharp: "CounterStrikeSharp",
	sourcemod: "SourceMod",
};

/**
 * Where each supported game keeps its add-ons on the data volume.
 * - tf2: cm2network/tf2 mounts the whole install; the game folder is `tf`.
 * - cs2: joedwards32/cs2 mounts the whole install; the game folder is `game/csgo`.
 * - l4d2: left4devops/l4d2 mounts only `left4dead2/addons` (at `/addons`).
 */
const TARGET_PATHS: Partial<
	Record<
		GameId,
		{ addonsDir: string; framework: ModFramework; gameDir: string | null }
	>
> = {
	cs2: {
		addonsDir: "game/csgo/addons",
		framework: "counterstrikesharp",
		gameDir: "game/csgo",
	},
	l4d2: { addonsDir: "", framework: "sourcemod", gameDir: null },
	tf2: { addonsDir: "tf/addons", framework: "sourcemod", gameDir: "tf" },
};

/** The plugin target of a game, or null when it has no plugin framework. */
export function sourceModTargetFor(gameId: GameId): SourceModTarget | null {
	const paths = TARGET_PATHS[gameId];
	if (!paths) {
		return null;
	}
	const frameworkDir = joinRel(
		paths.addonsDir,
		FRAMEWORK_FOLDER[paths.framework]
	);
	const pluginsDir = joinRel(frameworkDir, "plugins");
	return {
		...paths,
		disabledDir: joinRel(pluginsDir, "disabled"),
		frameworkDir,
		pluginsDir,
	};
}

/** Shown instead of the plugin tools for a game without a target. */
export function sourceModsUnsupportedReason(gameId: GameId): string {
	if (gameId === "gmod") {
		return "Garry's Mod add-ons are Lua scripts from the Steam Workshop. Set a Workshop collection for this server instead.";
	}
	return "Plugins are available for Team Fortress 2, Left 4 Dead 2 and Counter-Strike 2 servers.";
}

// ---------------------------------------------------------------------------
// Framework packages and where they come from
// ---------------------------------------------------------------------------

export const FrameworkPackageIdSchema = z.enum([
	"metamod",
	"sourcemod",
	"counterstrikesharp",
]);
export type FrameworkPackageId = z.infer<typeof FrameworkPackageIdSchema>;

export type PackageSource =
	| {
			/** Folder that lists the builds, without a trailing slash. */
			base: string;
			kind: "alliedmods";
			/** File in `base` whose text is the newest build's file name. */
			latest: string;
			/** `sourcemod` or `mmsource`: the start of every build's file name. */
			prefix: "mmsource" | "sourcemod";
	  }
	| {
			/** Name of the release asset to download. */
			asset: RegExp;
			kind: "github";
			/** `owner/name`. */
			repo: string;
	  };

export interface FrameworkPackage {
	id: FrameworkPackageId;
	/** Entry in the addons folder that shows the package is installed. */
	marker: string;
	name: string;
	source: PackageSource;
}

const CSS_ASSET = /^counterstrikesharp-with-runtime-linux-[\d.]+\.zip$/;

/**
 * What a framework install puts on the server, in install order.
 * Branches: SourceMod 1.12 and Metamod:Source 1.12 are the stable ones
 * (sourcemod.net and metamodsource.net downloads pages, 30 Nov 2026);
 * Metamod:Source 2.0 is the only branch that loads on CS2.
 */
export const FRAMEWORK_PACKAGES: Record<ModFramework, FrameworkPackage[]> = {
	counterstrikesharp: [
		{
			id: "metamod",
			marker: "metamod",
			name: "Metamod:Source",
			source: {
				base: "https://mms.alliedmods.net/mmsdrop/2.0",
				kind: "alliedmods",
				latest: "mmsource-latest-linux",
				prefix: "mmsource",
			},
		},
		{
			id: "counterstrikesharp",
			marker: "counterstrikesharp",
			name: "CounterStrikeSharp",
			source: {
				asset: CSS_ASSET,
				kind: "github",
				repo: "roflmuffin/CounterStrikeSharp",
			},
		},
	],
	sourcemod: [
		{
			id: "metamod",
			marker: "metamod",
			name: "Metamod:Source",
			source: {
				base: "https://mms.alliedmods.net/mmsdrop/1.12",
				kind: "alliedmods",
				latest: "mmsource-latest-linux",
				prefix: "mmsource",
			},
		},
		{
			id: "sourcemod",
			marker: "sourcemod",
			name: "SourceMod",
			source: {
				base: "https://sm.alliedmods.net/smdrop/1.12",
				kind: "alliedmods",
				latest: "sourcemod-latest-linux",
				prefix: "sourcemod",
			},
		},
	],
};

const DROP_FILE =
	/^(sourcemod|mmsource)-(\d+\.\d+\.\d+)-git(\d+)-linux\.tar\.gz$/;

/**
 * Version of an AlliedModders build from its file name
 * (`sourcemod-1.12.0-git7264-linux.tar.gz` is `1.12.0.7264`). Null when
 * the name is not a Linux build of `prefix`.
 */
export function dropFileVersion(
	fileName: string,
	prefix: "mmsource" | "sourcemod"
): string | null {
	const match = DROP_FILE.exec(fileName.trim());
	return match && match[1] === prefix ? `${match[2]}.${match[3]}` : null;
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export const CatalogKindSchema = z.enum(["plugin", "extension", "configs"]);
export type CatalogKind = z.infer<typeof CatalogKindSchema>;

export interface SourceCatalogEntry {
	/** Name of the GitHub release asset to download. */
	asset: RegExp;
	description: string;
	framework: ModFramework;
	/** Games it is offered for; null = every game of the framework. */
	games: readonly GameId[] | null;
	homepage: string;
	/** Lower case letters, digits and dashes. */
	id: string;
	kind: CatalogKind;
	/** SPDX id from the repository, or null when it states none. */
	licence: string | null;
	name: string;
	/** `owner/name` on GitHub. */
	repo: string;
}

/**
 * One-click installs. Every entry is the newest GitHub release of its
 * author's own repository; the asset names and archive layouts were read
 * from the releases on 30 Nov 2026.
 */
export const SOURCE_MOD_CATALOG: readonly SourceCatalogEntry[] = [
	{
		asset: /^sm-ripext-[\d.]+-linux\.zip$/,
		description:
			"Lets plugins talk to websites (HTTP and JSON). Many plugins that report to a site need it.",
		framework: "sourcemod",
		games: null,
		homepage: "https://github.com/ErikMinekus/sm-ripext",
		id: "sm-ripext",
		kind: "extension",
		licence: "GPL-3.0",
		name: "REST in Pawn",
		repo: "ErikMinekus/sm-ripext",
	},
	{
		asset: /^tf2-comp-fixes\.zip$/,
		description:
			"Bug fixes and game tweaks that competitive leagues ask for. They stay off until a league config turns them on.",
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/ldesgoui/tf2-comp-fixes",
		id: "tf2-comp-fixes",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "TF2 Competitive Fixes",
		repo: "ldesgoui/tf2-comp-fixes",
	},
	{
		asset: /^soap\.zip$/,
		description:
			"Deathmatch for warm-ups and practice: instant respawn, spawn points on competitive maps and health back after a kill.",
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/sapphonie/SOAP-TF2DM",
		id: "soap-tf2dm",
		kind: "plugin",
		licence: null,
		name: "SOAP Deathmatch",
		repo: "sapphonie/SOAP-TF2DM",
	},
	{
		asset: /^server-resources-updater\.zip$/,
		description:
			"RGL league configs and whitelists with the league's plugins: competitive fixes, pause, match timer, SrcTV+ and an updater that keeps them current.",
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/RGLgg/server-resources-updater",
		id: "rgl-server-resources",
		kind: "plugin",
		licence: "GPL-3.0",
		name: "RGL server resources",
		repo: "RGLgg/server-resources-updater",
	},
	{
		asset: /^etf2l_configs\.zip$/,
		description: "ETF2L league configs and whitelists for 6v6 and Highlander.",
		framework: "sourcemod",
		games: ["tf2"],
		homepage: "https://github.com/ETF2L/gameserver-configs",
		id: "etf2l-configs",
		kind: "configs",
		licence: null,
		name: "ETF2L configs",
		repo: "ETF2L/gameserver-configs",
	},
];

/** Catalog entries offered for a game. */
export function catalogFor(
	gameId: GameId,
	target: Pick<SourceModTarget, "framework">
): SourceCatalogEntry[] {
	return SOURCE_MOD_CATALOG.filter(
		(entry) =>
			entry.framework === target.framework &&
			(entry.games === null || entry.games.includes(gameId))
	);
}

export function catalogEntry(id: string): SourceCatalogEntry | undefined {
	return SOURCE_MOD_CATALOG.find((entry) => entry.id === id);
}

// ---------------------------------------------------------------------------
// Download allowlist
// ---------------------------------------------------------------------------

const ALLIEDMODS_PATHS: Record<string, RegExp> = {
	"mms.alliedmods.net":
		/^\/mmsdrop\/\d+\.\d+\/mmsource-\d+\.\d+\.\d+-git\d+-linux\.tar\.gz$/,
	"sm.alliedmods.net":
		/^\/smdrop\/\d+\.\d+\/sourcemod-\d+\.\d+\.\d+-git\d+-linux\.tar\.gz$/,
};
const GITHUB_RELEASE_PATH =
	/^\/([\w.-]+\/[\w.-]+)\/releases\/download\/[\w.+-]{1,100}\/([\w.+-]{1,200})$/;

/** GitHub repositories a download may come from (lower case). */
function allowedRepos(): Set<string> {
	const repos = new Set<string>();
	for (const entry of SOURCE_MOD_CATALOG) {
		repos.add(entry.repo.toLowerCase());
	}
	for (const packages of Object.values(FRAMEWORK_PACKAGES)) {
		for (const { source } of packages) {
			if (source.kind === "github") {
				repos.add(source.repo.toLowerCase());
			}
		}
	}
	return repos;
}

/**
 * Whether a URL may be passed to `fs.pull` for a framework or catalog
 * install: https on the default port, no credentials, and either a Linux
 * build on the two AlliedModders download hosts or a release asset of a
 * repository this file names. The agent follows GitHub's redirect to its
 * file host itself and re-checks every hop (apps/agent/src/pull.ts).
 */
export function isAllowedSourceModUrl(url: string): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (
		parsed.protocol !== "https:" ||
		parsed.port !== "" ||
		parsed.username !== "" ||
		parsed.password !== "" ||
		parsed.search !== "" ||
		parsed.hash !== ""
	) {
		return false;
	}
	const drop = ALLIEDMODS_PATHS[parsed.hostname];
	if (drop) {
		return drop.test(parsed.pathname);
	}
	if (parsed.hostname !== "github.com") {
		return false;
	}
	const match = GITHUB_RELEASE_PATH.exec(parsed.pathname);
	return Boolean(match?.[1] && allowedRepos().has(match[1].toLowerCase()));
}

/** Release asset URL on github.com (checked by {@link isAllowedSourceModUrl}). */
export function githubAssetUrl(
	repo: string,
	tag: string,
	asset: string
): string {
	return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
}

const ARCHIVE_NAME = /^[\w.+-]{1,200}\.(zip|tar\.gz|tgz)$/;

/** A file name the staging folder accepts for a downloaded archive. */
export function isSafeArchiveName(name: string): boolean {
	return ARCHIVE_NAME.test(name) && !name.startsWith(".");
}

// ---------------------------------------------------------------------------
// Plugins on disk
// ---------------------------------------------------------------------------

const SMX_NAME = /^[\w.+-]{1,120}\.smx$/;
const FOLDER_NAME = /^[\w.+-]{1,120}$/;

/**
 * Whether `name` can be a plugin in the plugins folder: an `.smx` file for
 * SourceMod, a folder for CounterStrikeSharp. Never a path.
 */
export function isSafePluginName(
	name: string,
	framework: ModFramework
): boolean {
	if (name.startsWith(".")) {
		return false;
	}
	if (framework === "sourcemod") {
		return SMX_NAME.test(name);
	}
	return FOLDER_NAME.test(name) && name !== "disabled";
}

/** What a plugin entry of the plugins folder looks like for a framework. */
export function isPluginEntry(
	entry: { name: string; type: string },
	framework: ModFramework
): boolean {
	const wanted = framework === "sourcemod" ? "file" : "directory";
	return entry.type === wanted && isSafePluginName(entry.name, framework);
}

// ---------------------------------------------------------------------------
// Archive layouts
// ---------------------------------------------------------------------------

export interface LayoutEntry {
	name: string;
	type: "directory" | "file" | "symlink";
}

/**
 * How the top level of an unpacked archive maps onto the server:
 * - `game`: folders of the game folder (`addons`, `cfg`, `maps` ...).
 * - `addons`: folders of the addons folder (`sourcemod`, `metamod` ...).
 * - `framework`: folders of the framework folder (`plugins`, `gamedata` ...).
 * - `loose`: plugin or config files with no folders.
 * - `wrapped`: one folder that holds one of the layouts above.
 */
export type ArchiveLayout =
	| "addons"
	| "framework"
	| "game"
	| "loose"
	| "wrapped";

const GAME_DIRS = new Set([
	"addons",
	"cfg",
	"custom",
	"maps",
	"materials",
	"models",
	"particles",
	"resource",
	"scripts",
	"sound",
]);
const ADDONS_DIRS = new Set(["counterstrikesharp", "metamod", "sourcemod"]);
const FRAMEWORK_DIRS: Record<ModFramework, ReadonlySet<string>> = {
	counterstrikesharp: new Set(["configs", "gamedata", "plugins", "shared"]),
	sourcemod: new Set([
		"configs",
		"data",
		"extensions",
		"gamedata",
		"plugins",
		"scripting",
		"translations",
	]),
};
const SMX_FILE = /\.smx$/i;
const CFG_FILE = /\.cfg$/i;
const VDF_FILE = /\.vdf$/i;
const TXT_FILE = /\.txt$/i;
/** Read-me style files that are not configuration. */
const NOTES_FILE = /^(readme|licen[cs]e|changelog|changes|copying|credits)\b/i;

function directories(entries: readonly LayoutEntry[]): string[] {
	return entries
		.filter((entry) => entry.type === "directory")
		.map((entry) => entry.name);
}

/** The layout of an unpacked archive, or null when it is not recognised. */
export function detectArchiveLayout(
	entries: readonly LayoutEntry[],
	framework: ModFramework
): ArchiveLayout | null {
	const dirs = directories(entries);
	if (dirs.includes("addons")) {
		return "game";
	}
	if (dirs.some((name) => ADDONS_DIRS.has(name))) {
		return "addons";
	}
	if (dirs.some((name) => FRAMEWORK_DIRS[framework].has(name))) {
		return "framework";
	}
	if (dirs.some((name) => GAME_DIRS.has(name))) {
		return "game";
	}
	const files = entries.filter((entry) => entry.type === "file");
	if (
		files.some(
			(file) =>
				(framework === "sourcemod" && SMX_FILE.test(file.name)) ||
				CFG_FILE.test(file.name)
		)
	) {
		return "loose";
	}
	return dirs.length === 1 ? "wrapped" : null;
}

export interface LayoutPlan {
	/** Top-level entries to merge: `from` is the entry's name, `to` its path on the data root. */
	moves: { from: string; to: string; type: "directory" | "file" }[];
	/** Top-level entries left out (read-me files, folders with no place on this server). */
	skipped: string[];
}

type Placement = (entry: LayoutEntry, target: SourceModTarget) => string | null;

/** Where a top-level entry of each layout goes; null = it has no place. */
const PLACEMENTS: Record<Exclude<ArchiveLayout, "wrapped">, Placement> = {
	addons: (entry, target) => {
		const wanted =
			entry.type === "directory"
				? ADDONS_DIRS.has(entry.name)
				: VDF_FILE.test(entry.name);
		return wanted ? joinRel(target.addonsDir, entry.name) : null;
	},
	framework: (entry, target) =>
		entry.type === "directory" &&
		FRAMEWORK_DIRS[target.framework].has(entry.name)
			? joinRel(target.frameworkDir, entry.name)
			: null,
	game: (entry, target) => {
		if (!(entry.type === "directory" && GAME_DIRS.has(entry.name))) {
			return null;
		}
		if (entry.name === "addons") {
			// "" is the data root itself: the caller merges into it.
			return target.addonsDir;
		}
		return target.gameDir === null ? null : joinRel(target.gameDir, entry.name);
	},
	loose: (entry, target) => {
		if (entry.type !== "file") {
			return null;
		}
		if (SMX_FILE.test(entry.name)) {
			return target.framework === "sourcemod"
				? joinRel(target.pluginsDir, entry.name)
				: null;
		}
		// League configs ship their item whitelists as .txt next to the .cfg files.
		const isConfig =
			CFG_FILE.test(entry.name) ||
			(TXT_FILE.test(entry.name) && !NOTES_FILE.test(entry.name));
		return isConfig && target.gameDir !== null
			? joinRel(target.gameDir, "cfg", entry.name)
			: null;
	},
};

/** Where each top-level entry of an unpacked archive goes on this server. */
export function planLayout(
	layout: Exclude<ArchiveLayout, "wrapped">,
	entries: readonly LayoutEntry[],
	target: SourceModTarget
): LayoutPlan {
	const plan: LayoutPlan = { moves: [], skipped: [] };
	for (const entry of entries) {
		const to =
			entry.type === "symlink" ? null : PLACEMENTS[layout](entry, target);
		if (to === null || entry.type === "symlink") {
			plan.skipped.push(entry.name);
			continue;
		}
		plan.moves.push({ from: entry.name, to, type: entry.type });
	}
	return plan;
}

// ---------------------------------------------------------------------------
// What an install may overwrite or delete
// ---------------------------------------------------------------------------

/** Files in the game's `cfg` folder that belong to the customer. */
const CUSTOMER_CFG = new Set([
	"autoexec.cfg",
	"banned_ip.cfg",
	"banned_user.cfg",
	"mapcycle.txt",
	"motd.txt",
	"motd_text.txt",
	"server.cfg",
]);

function within(path: string, dir: string): boolean {
	return dir === "" ? path.length > 0 : path.startsWith(`${dir}/`);
}

/**
 * Whether an existing file is a customer's configuration, which an install
 * or update must leave as it is: the framework's `configs` and `data`
 * folders, Metamod's plugin list, `cfg/sourcemod` and the server's own cfg
 * files. New files in those places are still added.
 */
export function isUserConfigPath(
	path: string,
	target: SourceModTarget
): boolean {
	if (
		within(path, joinRel(target.frameworkDir, "configs")) ||
		within(path, joinRel(target.frameworkDir, "data")) ||
		path === joinRel(target.addonsDir, "metamod", "metaplugins.ini")
	) {
		return true;
	}
	if (target.gameDir === null) {
		return false;
	}
	const cfg = joinRel(target.gameDir, "cfg");
	if (within(path, joinRel(cfg, "sourcemod"))) {
		return true;
	}
	const slash = path.lastIndexOf("/");
	return (
		path.slice(0, slash) === cfg && CUSTOMER_CFG.has(path.slice(slash + 1))
	);
}

/**
 * Folders that only the framework writes to. An update replaces them as a
 * whole; everything else is merged file by file so files of other plugins
 * stay.
 */
export function frameworkOwnedDirs(target: SourceModTarget): string[] {
	const metamodBin = joinRel(target.addonsDir, "metamod", "bin");
	if (target.framework === "sourcemod") {
		return [joinRel(target.frameworkDir, "bin"), metamodBin];
	}
	return [
		joinRel(target.frameworkDir, "api"),
		joinRel(target.frameworkDir, "bin"),
		joinRel(target.frameworkDir, "dotnet"),
		joinRel(target.frameworkDir, "gamedata"),
		metamodBin,
	];
}

/** Everything a framework removal deletes, relative to the data root. */
export function frameworkRemovalPaths(target: SourceModTarget): string[] {
	return [
		target.frameworkDir,
		joinRel(target.addonsDir, "metamod"),
		joinRel(target.addonsDir, "metamod.vdf"),
		joinRel(target.addonsDir, "metamod_x64.vdf"),
		joinRel(target.addonsDir, SOURCE_MOD_STATE_FILE),
	];
}

const UNSAFE_SEGMENT = /(^|\/)\.\.?(\/|$)|\\|\/\/|^\/|\0/;
const TRAILING_SLASHES = /\/+$/;
const ADDON_LOADER_FILE = /^(?!metamod)[\w+-][\w.+-]*\.(vdf|so|dll)$/i;

/**
 * Whether a path recorded for a catalog install may be deleted when that
 * install is removed: a file or folder below one of the framework's
 * content folders or the game's content folders, or an add-on's loader
 * file directly in the addons folder. Never one of those folders
 * themselves and never a customer's configuration.
 */
export function isRemovablePluginPath(
	recorded: string,
	target: SourceModTarget
): boolean {
	const path = recorded.replace(TRAILING_SLASHES, "");
	if (path === "" || UNSAFE_SEGMENT.test(path)) {
		return false;
	}
	if (isUserConfigPath(path, target)) {
		return false;
	}
	// An add-on that loads without the framework (its .vdf and library sit
	// directly in the addons folder). Metamod's own loaders are not one.
	const slash = path.lastIndexOf("/");
	if (
		path.slice(0, Math.max(slash, 0)) === target.addonsDir &&
		ADDON_LOADER_FILE.test(path.slice(slash + 1))
	) {
		return true;
	}
	const parents = [...FRAMEWORK_DIRS[target.framework]].map((name) =>
		joinRel(target.frameworkDir, name)
	);
	if (target.gameDir !== null) {
		for (const name of GAME_DIRS) {
			if (name !== "addons") {
				parents.push(joinRel(target.gameDir, name));
			}
		}
	}
	return parents.some((parent) => within(path, parent));
}

// ---------------------------------------------------------------------------
// Install record kept next to the files
// ---------------------------------------------------------------------------

/**
 * What the panel installed, kept as a file in the addons folder so a
 * restored backup still matches its own record. Customers can edit it:
 * it is only read for version labels and for the list of files a catalog
 * removal deletes, and every path in it is checked again before use.
 */
export const SOURCE_MOD_STATE_FILE = ".alchemy-mods.json";
export const MAX_RECORDED_FILES = 2000;

export const SourceModStateSchema = z.object({
	packages: z
		.record(
			z.string().max(64),
			z.object({ installedAt: z.number(), version: z.string().max(64) })
		)
		.default({}),
	plugins: z
		.record(
			z.string().max(64),
			z.object({
				files: z.array(z.string().max(512)).max(MAX_RECORDED_FILES),
				installedAt: z.number(),
				version: z.string().max(64),
			})
		)
		.default({}),
	v: z.literal(1),
});
export type SourceModState = z.infer<typeof SourceModStateSchema>;

/** The record in `text`, or an empty one when it is missing or damaged. */
export function parseSourceModState(text: string | null): SourceModState {
	if (text) {
		try {
			const parsed = SourceModStateSchema.safeParse(JSON.parse(text));
			if (parsed.success) {
				return parsed.data;
			}
		} catch {
			// Not JSON: start a new record.
		}
	}
	return { packages: {}, plugins: {}, v: 1 };
}

// ---------------------------------------------------------------------------
// CS2: Metamod has to be listed in gameinfo.gi
// ---------------------------------------------------------------------------

/**
 * CS2 only loads Metamod when `game/csgo/gameinfo.gi` lists it before the
 * game's own search path, and a game update can write that file new. The
 * panel adds the line once, and a hook in the image's `pre.sh` (run
 * "before the CS2 server starts", joedwards32/cs2 README) adds it again
 * after an update.
 */
export const CS2_GAMEINFO_FILE = "gameinfo.gi";
export const CS2_PRE_HOOK_FILE = "pre.sh";
export const METAMOD_GAMEINFO_LINE = "\t\t\tGame\tcsgo/addons/metamod";

const GAMEINFO_ANCHOR = /^[ \t]*Game_LowViolence[ \t]+csgo_lv\b.*$/m;
const GAMEINFO_METAMOD = /^[ \t]*Game[ \t]+csgo\/addons\/metamod\b.*(\r?\n|$)/m;

/**
 * `gameinfo.gi` with the Metamod search path. `changed` is false when it
 * was already there. Null when the file has no `Game_LowViolence` line to
 * put it under (then nothing must be written).
 */
export function patchGameInfo(
	content: string
): { changed: boolean; content: string } | null {
	if (GAMEINFO_METAMOD.test(content)) {
		return { changed: false, content };
	}
	const anchor = GAMEINFO_ANCHOR.exec(content);
	if (!anchor) {
		return null;
	}
	const end = anchor.index + anchor[0].length;
	const eol = content.includes("\r\n") ? "\r\n" : "\n";
	return {
		changed: true,
		content: `${content.slice(0, end)}${eol}${METAMOD_GAMEINFO_LINE}${content.slice(end)}`,
	};
}

/** `gameinfo.gi` without the Metamod search path. */
export function unpatchGameInfo(content: string): string {
	return content.replace(GAMEINFO_METAMOD, "");
}

export const METAMOD_HOOK_START =
	"# >>> alchemy metamod (managed, do not edit) >>>";
export const METAMOD_HOOK_END = "# <<< alchemy metamod <<<";

/** Adds the Metamod line again when a game update removed it. Fails quiet. */
const METAMOD_HOOK = [
	METAMOD_HOOK_START,
	'ALCHEMY_ROOT="$STEAMAPPDIR"',
	'[ -n "$ALCHEMY_ROOT" ] || ALCHEMY_ROOT=/home/steam/cs2-dedicated',
	'ALCHEMY_GAMEINFO="$ALCHEMY_ROOT/game/csgo/gameinfo.gi"',
	'if [ -f "$ALCHEMY_GAMEINFO" ] && ! grep -q "csgo/addons/metamod" "$ALCHEMY_GAMEINFO"; then',
	`\tawk '{ print } /Game_LowViolence/ && !done { print "\\t\\t\\tGame\\tcsgo/addons/metamod"; done = 1 }' "$ALCHEMY_GAMEINFO" > "$ALCHEMY_GAMEINFO.alchemy" && mv "$ALCHEMY_GAMEINFO.alchemy" "$ALCHEMY_GAMEINFO"`,
	"fi",
	METAMOD_HOOK_END,
].join("\n");

// The two marker lines above and everything between them.
const HOOK_BLOCK =
	/\n?# >>> alchemy metamod \(managed, do not edit\) >>>[\s\S]*?# <<< alchemy metamod <<<\n?/;
const LEADING_BLANK_LINES = /^\n+/;
const TRAILING_BLANK_LINES = /\n*$/;

/** `pre.sh` without the panel's block; the customer's own lines stay. */
export function withoutMetamodHook(script: string): string {
	return script.replace(HOOK_BLOCK, "\n").replace(LEADING_BLANK_LINES, "");
}

/** `pre.sh` (null = no file yet) with the panel's block at the end, once. */
export function withMetamodHook(script: string | null): string {
	const rest = withoutMetamodHook(script ?? "").replace(
		TRAILING_BLANK_LINES,
		""
	);
	const base = rest === "" ? "#!/bin/bash" : rest;
	return `${base}\n${METAMOD_HOOK}\n`;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export const SourceFrameworkPackageSchema = z.object({
	id: FrameworkPackageIdSchema,
	installed: z.boolean(),
	/** Newest build upstream; null when it could not be looked up. */
	latestVersion: z.string().nullable(),
	name: z.string(),
	/** Null when the panel did not install it (so the version is unknown). */
	version: z.string().nullable(),
});
export type SourceFrameworkPackage = z.infer<
	typeof SourceFrameworkPackageSchema
>;

export const SourcePluginSchema = z.object({
	/** True when it sits in the `disabled` folder. */
	disabled: z.boolean(),
	modifiedAt: z.number(),
	/** File name (SourceMod) or folder name (CounterStrikeSharp). */
	name: z.string(),
	/** Relative to the data root. */
	path: z.string(),
	sizeBytes: z.number(),
});
export type SourcePlugin = z.infer<typeof SourcePluginSchema>;

export const SourceCatalogItemSchema = z.object({
	description: z.string(),
	homepage: z.string(),
	id: z.string(),
	/** Null when not installed through the panel. */
	installedVersion: z.string().nullable(),
	kind: CatalogKindSchema,
	licence: z.string().nullable(),
	name: z.string(),
});
export type SourceCatalogItem = z.infer<typeof SourceCatalogItemSchema>;

export const SourceModsResponseSchema = z.object({
	catalog: z.array(SourceCatalogItemSchema),
	framework: z
		.object({
			/** True when every package of the framework is on the server. */
			installed: z.boolean(),
			name: z.string(),
			packages: z.array(SourceFrameworkPackageSchema),
			/** True when a package the panel installed has a newer build. */
			updateAvailable: z.boolean(),
		})
		.nullable(),
	plugins: z.array(SourcePluginSchema),
	/** Why `target` is null, in words for the customer. */
	reason: z.string().nullable(),
	target: SourceModTargetSchema.nullable(),
});
export type SourceModsResponse = z.infer<typeof SourceModsResponseSchema>;

export const InstallSourceFrameworkResponseSchema = z.object({
	/** Things the customer should know, for example a file that was kept. */
	notes: z.array(z.string()),
	packages: z.array(
		z.object({
			id: FrameworkPackageIdSchema,
			name: z.string(),
			version: z.string(),
		})
	),
	restartRequired: z.boolean(),
});
export type InstallSourceFrameworkResponse = z.infer<
	typeof InstallSourceFrameworkResponseSchema
>;

const CATALOG_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const InstallSourcePluginInputSchema = z.object({
	catalogId: z.string().regex(CATALOG_ID, "Unknown catalog entry"),
});
export type InstallSourcePluginInput = z.infer<
	typeof InstallSourcePluginInputSchema
>;

export const InstallSourcePluginResponseSchema = z.object({
	catalogId: z.string(),
	/** Files and folders put in place. */
	files: z.number(),
	/** Existing configuration files that were left as they are. */
	kept: z.array(z.string()),
	name: z.string(),
	restartRequired: z.boolean(),
	/** Parts of the archive with no place on this server. */
	skipped: z.array(z.string()),
	version: z.string(),
});
export type InstallSourcePluginResponse = z.infer<
	typeof InstallSourcePluginResponseSchema
>;

export const RemoveSourceCatalogInputSchema = InstallSourcePluginInputSchema;
export type RemoveSourceCatalogInput = InstallSourcePluginInput;

export const SourcePluginNameInputSchema = z.object({
	name: z.string().min(1).max(128),
});
export type SourcePluginNameInput = z.infer<typeof SourcePluginNameInputSchema>;

export const ToggleSourcePluginInputSchema = SourcePluginNameInputSchema.extend(
	{
		/** True moves the plugin into the `disabled` folder, false moves it back. */
		disabled: z.boolean(),
	}
);
export type ToggleSourcePluginInput = z.infer<
	typeof ToggleSourcePluginInputSchema
>;

/** Console command that loads plugin changes on a running SourceMod server. */
export const REFRESH_PLUGINS_COMMAND: Partial<Record<ModFramework, string>> = {
	sourcemod: "sm plugins refresh",
};
