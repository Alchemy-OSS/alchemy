import { z } from "zod";

import type { GameId } from "./games";
import {
	type ModFile,
	ModrinthRefSchema,
	ModSearchHitSchema,
	ModSearchQuerySchema,
	type ModVersion,
	minecraftGameVersion,
	modTargetFor,
} from "./mods";
import {
	DEFAULT_WORLD_NAME,
	isValidWorldName,
	WORLD_LEVEL_VARIABLE,
} from "./worlds";

/**
 * Datapacks (parity gap 21), Minecraft Java only. Datapacks come from
 * Modrinth (project type `datapack`) through the same control plane proxy,
 * host allow-list and size cap as mods (`./mods`), and land in the active
 * world's `datapacks` folder. Every server type can load them (Vanilla,
 * Paper, Fabric, Forge, modpacks), so there is no loader filter, only the
 * Minecraft version.
 *
 *   GET  /api/servers/:id/datapacks                                  -> InstalledDatapacksResponse [mods]
 *   GET  /api/servers/:id/datapacks/search?query=&offset=&limit=&sort= -> DatapackSearchResponse   [mods]
 *   GET  /api/servers/:id/datapacks/projects/:projectId/versions     -> ModVersionsResponse        [mods]
 *   POST /api/servers/:id/datapacks/install  InstallDatapackInput    -> InstallDatapackResponse    [mods]
 *   POST /api/servers/:id/datapacks/remove   RemoveDatapackInput     -> { ok }                     [mods]
 *
 * Modrinth facts this relies on (API v2, checked 29 Nov 2026): the search
 * facet `project_type:datapack` returns datapack projects (hits still say
 * `project_type: "mod"` in v2), and their versions carry the loader
 * `datapack` with a `.zip` primary file on cdn.modrinth.com with a sha1.
 *
 * Install: the agent pulls the zip to `<name>.zip.download` (the game
 * ignores that name), the control plane checks its sha1 against Modrinth's,
 * then renames it into place. A changed datapack loads after a reload in
 * the console (`datapackReloadCommand`) or a restart.
 */

/** Modrinth loader of datapack versions. */
export const DATAPACK_LOADER = "datapack";
/** Folder inside the world that holds datapacks. */
export const DATAPACK_FOLDER = "datapacks";
/**
 * Paths inside a world's datapacks folder (`world/datapacks/x.zip`): the
 * install records of datapacks share a collection with mods.
 */
export const DATAPACK_PATH = new RegExp(`(^|/)${DATAPACK_FOLDER}/`);
/** Suffix of a datapack while it downloads (the game skips it). */
export const DATAPACK_PART_SUFFIX = ".download";
/** Max length of a datapack file or folder name. */
export const DATAPACK_NAME_MAX_CHARS = 200;

const ZIP_SUFFIX = /\.zip$/i;
const SAFE_ZIP = /^[\w.+-]{1,200}\.zip$/;
const UNSAFE_CHARS = /[^\w.+-]+/g;
const LEADING_DOTS = /^\.+/;
const BAD_NAME_CHARS = /[/\\\0]/;

/** Where datapacks go and which Minecraft version they must support. */
export const DatapackTargetSchema = z.object({
	/** Relative to the data root, e.g. "world/datapacks". */
	directory: z.string(),
	/** Exact Minecraft version to filter by; null = no version filter. */
	gameVersion: z.string().nullable(),
	/** Active world name (the `LEVEL` startup variable, default "world"). */
	world: z.string(),
});
export type DatapackTarget = z.infer<typeof DatapackTargetSchema>;

/**
 * The datapack target of a server from its effective variables (`LEVEL`,
 * `VERSION`). Null for other games or a world name that is not a safe
 * folder name. `latestRelease` resolves `VERSION=LATEST` like `modTargetFor`.
 */
export function datapackTargetFor(
	gameId: GameId,
	variables: Partial<Record<string, string>>,
	latestRelease: string | null = null
): DatapackTarget | null {
	if (gameId !== "minecraft-java") {
		return null;
	}
	const world =
		(variables[WORLD_LEVEL_VARIABLE[gameId]] ?? "").trim() ||
		DEFAULT_WORLD_NAME[gameId];
	if (!isValidWorldName(world)) {
		return null;
	}
	return {
		directory: `${world}/${DATAPACK_FOLDER}`,
		gameVersion: minecraftGameVersion(variables, latestRelease),
		world,
	};
}

/**
 * Console command that loads changed datapacks without a restart. On Paper
 * and Purpur `reload` is the Bukkit command (plugins, asks to confirm), so
 * they get the vanilla one by its namespaced name.
 */
export function datapackReloadCommand(
	variables: Partial<Record<string, string>>
): string {
	const pluginServer =
		modTargetFor("minecraft-java", variables)?.kind === "plugin";
	return pluginServer ? "minecraft:reload" : "reload";
}

/** Why a server has no datapack target (shown instead of the datapacks UI). */
export function datapackUnsupportedReason(gameId: GameId): string {
	return gameId === "minecraft-java"
		? "The world name of this server can't hold datapacks. Pick another world in Worlds."
		: "Datapacks are available for Minecraft Java servers.";
}

/** Modrinth search facets: datapacks, plus the Minecraft version when known. */
export function datapackFacets(target: DatapackTarget): string[][] {
	const facets: string[][] = [[`project_type:${DATAPACK_LOADER}`]];
	if (target.gameVersion) {
		facets.push([`versions:${target.gameVersion}`]);
	}
	return facets;
}

/** Whether a Modrinth version is a datapack for the target's Minecraft version. */
export function isDatapackCompatible(
	version: Pick<ModVersion, "gameVersions" | "loaders">,
	target: Pick<DatapackTarget, "gameVersion">
): boolean {
	return (
		version.loaders.includes(DATAPACK_LOADER) &&
		(!target.gameVersion || version.gameVersions.includes(target.gameVersion))
	);
}

/** The zip of a datapack version: the primary file when it is a zip, else the first zip. */
export function datapackFile(
	version: Pick<ModVersion, "files">
): ModFile | null {
	const zips = version.files.filter((file) => ZIP_SUFFIX.test(file.filename));
	return zips.find((file) => file.primary) ?? zips[0] ?? null;
}

/**
 * A safe file name for a downloaded datapack zip (unsafe characters become
 * `_`, no leading dot), or null when it is not a `.zip`.
 */
export function safeDatapackFileName(filename: string): string | null {
	if (!ZIP_SUFFIX.test(filename)) {
		return null;
	}
	const base = filename
		.slice(0, -".zip".length)
		.replace(UNSAFE_CHARS, "_")
		.replace(LEADING_DOTS, "")
		.slice(0, DATAPACK_NAME_MAX_CHARS - ".zip".length);
	const name = `${base || "datapack"}.zip`;
	return SAFE_ZIP.test(name) ? name : null;
}

/** A file or folder name directly inside the datapacks folder (no path, no leading dot). */
export function isSafeDatapackName(name: string): boolean {
	return (
		name.length > 0 &&
		name.length <= DATAPACK_NAME_MAX_CHARS &&
		name.trim() === name &&
		!name.startsWith(".") &&
		!BAD_NAME_CHARS.test(name)
	);
}

/** Whether a listed entry is a datapack the game loads (a `.zip` file or a folder). */
export function isDatapackEntry(entry: {
	name: string;
	type: "directory" | "file" | "symlink";
}): boolean {
	if (!isSafeDatapackName(entry.name)) {
		return false;
	}
	return entry.type === "directory" || ZIP_SUFFIX.test(entry.name);
}

export const DatapackSearchQuerySchema = ModSearchQuerySchema.omit({
	source: true,
});
/** What a client sends; every field has a default. */
export type DatapackSearchQuery = Partial<
	z.output<typeof DatapackSearchQuerySchema>
>;

export const DatapackSearchResponseSchema = z.object({
	hits: z.array(ModSearchHitSchema),
	limit: z.number(),
	offset: z.number(),
	target: DatapackTargetSchema,
	totalHits: z.number(),
});
export type DatapackSearchResponse = z.infer<
	typeof DatapackSearchResponseSchema
>;

const DatapackNameSchema = z
	.string()
	.refine(isSafeDatapackName, { message: "Invalid datapack name" });

export const InstallDatapackInputSchema = z.object({
	projectId: z.string().trim().min(1).max(128),
	/**
	 * Update: the installed file this version replaces. It is removed once
	 * the new file is in place (kept when the names match).
	 */
	replaces: DatapackNameSchema.optional(),
	/** Omit to install the newest version for the server's Minecraft version. */
	versionId: z.string().trim().min(1).max(64).optional(),
});
export type InstallDatapackInput = z.input<typeof InstallDatapackInputSchema>;

export const InstalledDatapackSchema = z.object({
	fileName: z.string(),
	/** True for an unpacked folder (added by hand, never from Modrinth). */
	folder: z.boolean(),
	modifiedAt: z.number(),
	/** Known when installed through the panel or matched by sha1. */
	modrinth: ModrinthRefSchema.nullable(),
	/** Relative to the data root, e.g. "world/datapacks/Terralith_1.21_v2.5.8.zip". */
	path: z.string(),
	/** 0 for folders (not summed). */
	sizeBytes: z.number(),
});
export type InstalledDatapack = z.infer<typeof InstalledDatapackSchema>;

export const InstalledDatapacksResponseSchema = z.object({
	datapacks: z.array(InstalledDatapackSchema),
	/** Human readable reason when `target` is null. */
	reason: z.string().nullable(),
	/** Null when the server can't hold datapacks (see `reason`). */
	target: DatapackTargetSchema.nullable(),
});
export type InstalledDatapacksResponse = z.infer<
	typeof InstalledDatapacksResponseSchema
>;

export const InstallDatapackResponseSchema = z.object({
	datapack: InstalledDatapackSchema,
	/** True: a running game picks it up after `/reload` or a restart. */
	reloadRequired: z.boolean(),
});
export type InstallDatapackResponse = z.infer<
	typeof InstallDatapackResponseSchema
>;

export const RemoveDatapackInputSchema = z.object({
	fileName: DatapackNameSchema,
});
export type RemoveDatapackInput = z.infer<typeof RemoveDatapackInputSchema>;

export const RemoveDatapackResponseSchema = z.object({ ok: z.literal(true) });
