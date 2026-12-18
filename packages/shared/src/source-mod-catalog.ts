import { z } from "zod";

import type { GameId } from "./games";
import { SOURCE_MOD_CATALOG } from "./source-mod-catalog-data";
import type { ModFramework, SourceModTarget } from "./source-mods";

/**
 * The SourceMod catalog of the Mods tab: plugins, extensions and league
 * configs a customer installs with one click.
 *
 * Every entry is pinned to one GitHub release of its authors' own
 * repository, with the name, size and sha256 of each file. The control
 * plane builds the URL from these fields, the agent downloads it, and the
 * control plane reads the file back and compares the sha256 before
 * anything is put in place. A new version is a change to the entries in
 * `./source-mod-catalog-data`.
 *
 * Nothing here is made or checked by Alchemy beyond that: the licence is
 * the one the repository states, and the descriptions say what the
 * authors' read-me files say.
 */

export const CatalogKindSchema = z.enum([
	"plugin",
	"extension",
	"library",
	"configs",
]);
export type CatalogKind = z.infer<typeof CatalogKindSchema>;

/** One file of a release, as published. */
export interface PinnedFile {
	/** Release asset name. */
	name: string;
	/** Lower case hex. */
	sha256: string;
	size: number;
}

/** Framework folders a single released file may be put into. */
export type CatalogFileDir = "extensions" | "gamedata" | "plugins";

export type CatalogDownload =
	/** An archive in one of the layouts `detectArchiveLayout` knows. */
	| { archive: PinnedFile; kind: "archive" }
	/** Single files, each into a folder of the framework. */
	| {
			files: readonly (PinnedFile & { dir: CatalogFileDir })[];
			kind: "files";
	  };

export interface SourceCatalogEntry {
	description: string;
	download: CatalogDownload;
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
	/** Catalog entries this one needs; they are installed with it. */
	requires: readonly string[];
	/** Release tag the files belong to. */
	tag: string;
	/** Version shown to the customer and kept in the install record. */
	version: string;
}

/** Catalog entries offered for a game. */
export function catalogFor(
	gameId: GameId,
	target: Pick<SourceModTarget, "framework">,
	catalog: readonly SourceCatalogEntry[] = SOURCE_MOD_CATALOG
): SourceCatalogEntry[] {
	return catalog.filter(
		(entry) =>
			entry.framework === target.framework &&
			(entry.games === null || entry.games.includes(gameId))
	);
}

/** Release asset URL on github.com (checked by `isAllowedSourceModUrl`). */
export function githubAssetUrl(
	repo: string,
	tag: string,
	asset: string
): string {
	return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}`;
}

/** A file to download for an entry, with where it goes in a files download. */
export interface CatalogFile extends PinnedFile {
	dir: CatalogFileDir | null;
	url: string;
}

/** The files to download for an entry, in order. */
export function catalogFiles(entry: SourceCatalogEntry): CatalogFile[] {
	const files =
		entry.download.kind === "archive"
			? [{ ...entry.download.archive, dir: null }]
			: entry.download.files;
	return files.map((file) => ({
		...file,
		url: githubAssetUrl(entry.repo, entry.tag, file.name),
	}));
}

/** Bytes to download for an entry. */
export function catalogSize(entry: SourceCatalogEntry): number {
	return catalogFiles(entry).reduce((sum, file) => sum + file.size, 0);
}

/** Every pinned download URL, for the allowlist. */
export function catalogUrls(
	catalog: readonly SourceCatalogEntry[] = SOURCE_MOD_CATALOG
): Set<string> {
	return new Set(
		catalog.flatMap((entry) => catalogFiles(entry).map((file) => file.url))
	);
}

export const SourceCatalogItemSchema = z.object({
	description: z.string(),
	homepage: z.string(),
	id: z.string(),
	/** Null when not installed through the panel. */
	installedVersion: z.string().nullable(),
	kind: CatalogKindSchema,
	licence: z.string().nullable(),
	name: z.string(),
	/** Ids of the catalog entries installed together with this one. */
	requires: z.array(z.string()),
	/** Bytes to download. */
	sizeBytes: z.number(),
	/** The version an install puts on the server. */
	version: z.string(),
});
export type SourceCatalogItem = z.infer<typeof SourceCatalogItemSchema>;

/** What the Mods tab shows for an entry. */
export function catalogItem(
	entry: SourceCatalogEntry,
	installedVersion: string | null
): SourceCatalogItem {
	return {
		description: entry.description,
		homepage: entry.homepage,
		id: entry.id,
		installedVersion,
		kind: entry.kind,
		licence: entry.licence,
		name: entry.name,
		requires: [...entry.requires],
		sizeBytes: catalogSize(entry),
		version: entry.version,
	};
}
