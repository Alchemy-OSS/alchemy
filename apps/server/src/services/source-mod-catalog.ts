import type { GameId } from "@alchemy/shared/games";
import {
	type CatalogFile,
	catalogFiles,
	catalogFor,
	type SourceCatalogEntry,
} from "@alchemy/shared/source-mod-catalog";
import { SOURCE_MOD_CATALOG } from "@alchemy/shared/source-mod-catalog-data";
import {
	type InstallSourcePluginResponse,
	isAllowedSourceModUrl,
	isRemovablePluginPath,
	isSafeArchiveName,
	joinRel,
	MAX_RECORDED_FILES,
	type SourceModTarget,
} from "@alchemy/shared/source-mods";

import { ApiHttpError, conflict, notFound } from "../lib/errors";
import { rpcTimeoutFor } from "../tunnel/rpc";
import { remoteDigest, remoteSha1TimeoutMs } from "./modrinth-files";
import {
	inParallel,
	inStagingDir,
	mergeStaged,
	RemoteFs,
	readState,
	requireFramework,
	rulesFor,
	type SourceModDeps,
	writeState,
} from "./source-mods";

/**
 * One-click installs from the pinned SourceMod catalog
 * (`@alchemy/shared/source-mod-catalog`). Each file is downloaded by the
 * agent into a staging folder, read back and compared with its pinned
 * sha256, and only then unpacked and put in place with the same rules as
 * the framework install: customer configuration is kept and a plugin that
 * was switched off stays off.
 */

const DELETE_WORKERS = 6;
const TRAILING_SLASHES = /\/+$/;
/** A single released file put straight into a framework folder. */
const SINGLE_FILE = /^[\w+-][\w.+-]{0,119}$/;

function catalogOf(deps: Pick<SourceModDeps, "catalog">) {
	return deps.catalog ?? SOURCE_MOD_CATALOG;
}

/** The entry and the entries it needs that the server does not have yet. */
function installOrder(
	catalog: readonly SourceCatalogEntry[],
	entry: SourceCatalogEntry,
	installed: ReadonlySet<string>
): SourceCatalogEntry[] {
	const needed = entry.requires
		.filter((id) => !installed.has(id))
		.map((id) => catalog.find((item) => item.id === id));
	if (needed.some((item) => item === undefined)) {
		throw notFound("Something this entry needs is not in the catalog");
	}
	return [...(needed as SourceCatalogEntry[]), entry];
}

/**
 * How long an install request may take: a download and a read-back per
 * file, for the entry and everything it needs.
 */
export function catalogInstallTimeoutMs(
	deps: Pick<SourceModDeps, "catalog">,
	gameId: GameId,
	target: SourceModTarget,
	catalogId: string
): number {
	const catalog = catalogFor(gameId, target, catalogOf(deps));
	const entry = catalog.find((item) => item.id === catalogId);
	if (!entry) {
		return rpcTimeoutFor("fs.pull");
	}
	const ids = new Set([entry.id, ...entry.requires]);
	return catalog
		.filter((item) => ids.has(item.id))
		.flatMap((item) => catalogFiles(item))
		.reduce(
			(sum, file) =>
				sum + rpcTimeoutFor("fs.pull") + remoteSha1TimeoutMs(file.size),
			0
		);
}

function downloadInvalid(name: string): ApiHttpError {
	return new ApiHttpError(
		502,
		"download_mismatch",
		`The download of ${name} is not the published file, so nothing was installed. Try again later.`
	);
}

/** Download one pinned file to `path` and check its sha256. */
async function pullPinned(
	deps: SourceModDeps,
	fs: RemoteFs,
	path: string,
	file: CatalogFile,
	entry: SourceCatalogEntry
): Promise<void> {
	if (!isAllowedSourceModUrl(file.url)) {
		throw downloadInvalid(entry.name);
	}
	await fs.pull(path, file.url);
	const digest = await remoteDigest(deps.hub, deps.serverId, path, "sha256");
	if (digest !== file.sha256) {
		throw downloadInvalid(entry.name);
	}
}

/** Where a file of the download goes in the staging folder. */
function stagedPath(dir: string, file: CatalogFile): string | null {
	if (file.dir === null) {
		return isSafeArchiveName(file.name) ? joinRel(dir, file.name) : null;
	}
	return SINGLE_FILE.test(file.name)
		? joinRel(dir, "stage", file.dir, file.name)
		: null;
}

/** Download, check and put one entry in place; returns the merge result. */
function installEntry(
	deps: SourceModDeps,
	fs: RemoteFs,
	target: SourceModTarget,
	entry: SourceCatalogEntry
) {
	return inStagingDir(fs, async (dir) => {
		const stage = joinRel(dir, "stage");
		for (const file of catalogFiles(entry)) {
			const path = stagedPath(dir, file);
			if (path === null) {
				throw downloadInvalid(entry.name);
			}
			await pullPinned(deps, fs, path, file, entry);
			if (file.dir === null) {
				await fs.extract(path, stage);
			}
		}
		return mergeStaged(fs, stage, target, rulesFor(target, "plugin"));
	});
}

/**
 * Install or update one catalog entry, with the entries it needs that the
 * server does not have yet (those first).
 */
export async function installCatalogPlugin(
	deps: SourceModDeps,
	gameId: GameId,
	target: SourceModTarget,
	catalogId: string
): Promise<InstallSourcePluginResponse> {
	const catalog = catalogFor(gameId, target, catalogOf(deps));
	const entry = catalog.find((item) => item.id === catalogId);
	if (!entry) {
		throw notFound("That entry is not in the catalog for this game");
	}
	const fs = new RemoteFs(deps.hub, deps.serverId);
	await requireFramework(fs, target);
	const before = await readState(fs, target);
	const order = installOrder(
		catalog,
		entry,
		new Set(Object.keys(before.plugins))
	);
	const result: InstallSourcePluginResponse = {
		alsoInstalled: [],
		catalogId: entry.id,
		files: 0,
		kept: [],
		name: entry.name,
		restartRequired: true,
		skipped: [],
		version: entry.version,
	};
	for (const item of order) {
		const merged = await installEntry(deps, fs, target, item);
		// Read again: the record is written after every entry, so a failure
		// part way still leaves the entries before it recorded.
		const state = await readState(fs, target);
		// Files of an earlier version stay on the list, so a removal still finds them.
		const files = [
			...new Set([...merged.moved, ...(state.plugins[item.id]?.files ?? [])]),
		].slice(0, MAX_RECORDED_FILES);
		state.plugins[item.id] = {
			files,
			installedAt: (deps.now ?? Date.now)(),
			version: item.version,
		};
		await writeState(fs, target, state);
		result.files += merged.moved.length;
		result.kept.push(...merged.kept);
		result.skipped.push(...merged.skippedParts);
		if (item !== entry) {
			result.alsoInstalled.push(item.name);
		}
	}
	return result;
}

/**
 * Delete the files a catalog install put in place. Configuration files
 * stay, files another installed entry also put there stay, and every
 * recorded path is checked again before it is deleted. Refused while an
 * installed entry needs this one.
 */
export async function removeCatalogPlugin(
	deps: SourceModDeps,
	target: SourceModTarget,
	catalogId: string
): Promise<{ name: string; removed: number }> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const state = await readState(fs, target);
	const record = state.plugins[catalogId];
	if (!record) {
		throw notFound("That entry was not installed from the panel");
	}
	const catalog = catalogOf(deps);
	const neededBy = catalog.filter(
		(item) =>
			item.id !== catalogId &&
			state.plugins[item.id] !== undefined &&
			item.requires.includes(catalogId)
	);
	if (neededBy.length > 0) {
		throw conflict(
			`${neededBy.map((item) => item.name).join(" and ")} ${neededBy.length === 1 ? "needs" : "need"} it. Remove ${neededBy.length === 1 ? "that" : "those"} first.`,
			"required_by"
		);
	}
	const others = Object.entries(state.plugins)
		.filter(([id]) => id !== catalogId)
		.flatMap(([, other]) =>
			other.files.map((path) => path.replace(TRAILING_SLASHES, ""))
		);
	// The same file, a folder another install put there, or a folder with
	// another install's files in it.
	const shared = (path: string) =>
		others.some(
			(other) =>
				other === path ||
				path.startsWith(`${other}/`) ||
				other.startsWith(`${path}/`)
		);
	const paths = new Set<string>();
	for (const recorded of record.files) {
		const path = recorded.replace(TRAILING_SLASHES, "");
		if (!isRemovablePluginPath(recorded, target) || shared(path)) {
			continue;
		}
		paths.add(path);
		// A plugin that was switched off since lives in the disabled folder.
		const slash = path.lastIndexOf("/");
		if (path.slice(0, slash) === target.pluginsDir) {
			paths.add(joinRel(target.disabledDir, path.slice(slash + 1)));
		}
	}
	let removed = 0;
	await inParallel([...paths], DELETE_WORKERS, async (path) => {
		if (await fs.deleteIfExists(path)) {
			removed += 1;
		}
	});
	Reflect.deleteProperty(state.plugins, catalogId);
	await writeState(fs, target, state);
	const entry = catalog.find((item) => item.id === catalogId);
	return { name: entry?.name ?? catalogId, removed };
}
