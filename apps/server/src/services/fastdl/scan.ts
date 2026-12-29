import {
	FASTDL_MAX_FILE_BYTES,
	FASTDL_MAX_FILES,
	FASTDL_MAX_TOTAL_BYTES,
	type FastDlGame,
	type FastDlSkipReason,
} from "@alchemy/shared/fastdl";
import type { FileEntry } from "@alchemy/shared/protocol";

import {
	extensionOf,
	FASTDL_FOLDERS,
	folderTypes,
	isPublishableName,
} from "./content";
import { isStockMap } from "./stock-maps";

/** Folders listed per run: each one is a request to the server. */
const MAX_FOLDERS = 2000;
/** Folders inside a download folder. */
const MAX_DEPTH = 12;

/** A file on the server that should be published. */
export interface FastDlSource {
	modifiedAt: number;
	/** Path the game asks for (`maps/arena.bsp`). */
	name: string;
	/** Path on the server, relative to the data folder. */
	path: string;
	size: number;
}

export interface FastDlScan {
	files: FastDlSource[];
	skipped: { path: string; reason: FastDlSkipReason }[];
}

export type ListFolder = (path: string) => Promise<FileEntry[]>;

interface Limits {
	maxFileBytes: number;
	maxFiles: number;
	maxFolders: number;
	maxTotalBytes: number;
}

const LIMITS: Limits = {
	maxFileBytes: FASTDL_MAX_FILE_BYTES,
	maxFiles: FASTDL_MAX_FILES,
	maxFolders: MAX_FOLDERS,
	maxTotalBytes: FASTDL_MAX_TOTAL_BYTES,
};

/** Names from the server are data: one that is no plain name is never followed. */
const isPlainName = (name: string): boolean =>
	name !== "" &&
	name !== "." &&
	name !== ".." &&
	!name.includes("/") &&
	!name.includes("\\");

const byName = (a: { name: string }, b: { name: string }): number => {
	if (a.name === b.name) {
		return 0;
	}
	return a.name < b.name ? -1 : 1;
};

const folderRank = (name: string): number =>
	(FASTDL_FOLDERS as readonly string[]).indexOf(name.split("/")[0] ?? "");

/**
 * Find what to publish: the download folders of every content pack
 * (`tf/custom/<pack>/maps`) and of the game itself (`tf/maps`). Only
 * folders named here are ever opened, links are never followed, and the
 * maps that come with the game are left out. A listing that fails fails
 * the whole scan, so nothing is taken for deleted by mistake.
 */
class Scan {
	private readonly found = new Map<string, FastDlSource>();
	private readonly gameId: string;
	private readonly limits: Limits;
	private readonly list: ListFolder;
	private folders = 0;
	readonly skipped: FastDlScan["skipped"] = [];

	constructor(list: ListFolder, gameId: string, limits: Limits) {
		this.gameId = gameId;
		this.limits = limits;
		this.list = list;
	}

	/** The plain entries of a folder, in a fixed order; empty once the folder limit is reached. */
	private async entries(path: string): Promise<FileEntry[]> {
		if (this.folders >= this.limits.maxFolders) {
			this.skipped.push({ path, reason: "limit" });
			return [];
		}
		this.folders += 1;
		const entries = await this.list(path);
		return entries.filter((entry) => isPlainName(entry.name)).sort(byName);
	}

	private file(entry: FileEntry, path: string, name: string, inPack: boolean) {
		if (!inPack && isStockMap(this.gameId, name)) {
			return;
		}
		if (!isPublishableName(name)) {
			this.skipped.push({ path, reason: "name" });
			return;
		}
		// The first one wins, as in the game: packs come before its own folder.
		if (!this.found.has(name)) {
			this.found.set(name, {
				modifiedAt: entry.modifiedAt,
				name,
				path,
				size: entry.size,
			});
		}
	}

	private async walk(
		path: string,
		name: string,
		types: readonly string[],
		inPack: boolean,
		depth: number
	): Promise<void> {
		for (const entry of await this.entries(path)) {
			const childPath = `${path}/${entry.name}`;
			const childName = `${name}/${entry.name}`;
			if (entry.type === "directory") {
				if (depth >= MAX_DEPTH) {
					this.skipped.push({ path: childPath, reason: "limit" });
				} else {
					await this.walk(childPath, childName, types, inPack, depth + 1);
				}
			} else if (entry.type === "symlink") {
				this.skipped.push({ path: childPath, reason: "link" });
			} else if (types.includes(extensionOf(entry.name))) {
				this.file(entry, childPath, childName, inPack);
			}
		}
	}

	/** The download folders directly inside `path`. */
	private async content(
		path: string,
		entries: FileEntry[],
		inPack: boolean
	): Promise<void> {
		for (const entry of entries) {
			const types = folderTypes(entry.name, inPack);
			if (!types) {
				continue;
			}
			const childPath = `${path}/${entry.name}`;
			if (entry.type === "directory") {
				await this.walk(childPath, entry.name, types, inPack, 1);
			} else if (entry.type === "symlink") {
				this.skipped.push({ path: childPath, reason: "link" });
			}
		}
	}

	private async packs(path: string): Promise<void> {
		for (const entry of await this.entries(path)) {
			const packPath = `${path}/${entry.name}`;
			if (entry.type === "directory") {
				await this.content(packPath, await this.entries(packPath), true);
			} else if (entry.type === "symlink") {
				this.skipped.push({ path: packPath, reason: "link" });
			}
		}
	}

	async run(game: FastDlGame): Promise<FastDlScan> {
		const root = await this.entries(game.folder);
		const packs = root.find((entry) => entry.name === game.packs);
		if (packs?.type === "directory") {
			await this.packs(`${game.folder}/${game.packs}`);
		} else if (packs?.type === "symlink") {
			this.skipped.push({
				path: `${game.folder}/${game.packs}`,
				reason: "link",
			});
		}
		await this.content(game.folder, root, false);
		return { files: this.withinLimits(), skipped: this.skipped };
	}

	/** Maps first, then by name, until the limits of a server are reached. */
	private withinLimits(): FastDlSource[] {
		const sorted = [...this.found.values()].sort(
			(a, b) => folderRank(a.name) - folderRank(b.name) || byName(a, b)
		);
		const files: FastDlSource[] = [];
		let total = 0;
		for (const file of sorted) {
			if (file.size > this.limits.maxFileBytes) {
				this.skipped.push({ path: file.path, reason: "too_large" });
			} else if (
				files.length >= this.limits.maxFiles ||
				total + file.size > this.limits.maxTotalBytes
			) {
				this.skipped.push({ path: file.path, reason: "limit" });
			} else {
				files.push(file);
				total += file.size;
			}
		}
		return files;
	}
}

export function scanFastDl(
	list: ListFolder,
	gameId: string,
	game: FastDlGame,
	limits: Partial<Limits> = {}
): Promise<FastDlScan> {
	return new Scan(list, gameId, { ...LIMITS, ...limits }).run(game);
}
