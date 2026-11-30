import { randomBytes } from "node:crypto";

import type { GameId } from "@alchemy/shared/games";
import type { FileEntry } from "@alchemy/shared/protocol";
import {
	MAX_SOURCE_ADMINS,
	parseAdminsSimple,
	parseCssAdmins,
	RELOAD_ADMINS_COMMAND,
	type SaveSourceAdminsResponse,
	type SourceAdmin,
	type SourceAdminsResponse,
	serializeAdminsSimple,
	serializeCssAdmins,
	sourceAdminProblem,
} from "@alchemy/shared/source-admins";
import {
	CS2_GAMEINFO_FILE,
	CS2_PRE_HOOK_FILE,
	catalogFor,
	detectArchiveLayout,
	dropFileVersion,
	FRAMEWORK_NAMES,
	FRAMEWORK_PACKAGES,
	frameworkOwnedDirs,
	frameworkRemovalPaths,
	githubAssetUrl,
	type InstallSourceFrameworkResponse,
	type InstallSourcePluginResponse,
	isAllowedSourceModUrl,
	isPluginEntry,
	isRemovablePluginPath,
	isSafeArchiveName,
	isSafePluginName,
	isUserConfigPath,
	joinRel,
	MAX_RECORDED_FILES,
	type PackageSource,
	parseSourceModState,
	patchGameInfo,
	planLayout,
	REFRESH_PLUGINS_COMMAND,
	SOURCE_MOD_STATE_FILE,
	type SourceModState,
	type SourceModsResponse,
	type SourceModTarget,
	type SourcePlugin,
	unpatchGameInfo,
	withMetamodHook,
	withoutMetamodHook,
} from "@alchemy/shared/source-mods";
import { z } from "zod";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import { JsonClient } from "../lib/json-client";
import { createLogger, errorMessage } from "../lib/logger";
import { LruCache } from "../lib/lru-cache";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError } from "../tunnel/rpc";

const log = createLogger("source-mods");

const LATEST_TTL_MS = 30 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** File operations one install may run on the VM before it is refused. */
const MAX_INSTALL_OPS = 6000;
const DELETE_BATCH = 100;
const RENAME_WORKERS = 6;
/** How deep a single wrapping folder is followed in an archive. */
const MAX_WRAP_DEPTH = 2;
const LEADING_V = /^v(?=\d)/;
const TRAILING_SLASHES = /\/+$/;
const COMMENT_LINE = /^\s*(\/\/|;|$)/;

const GithubRelease = z.object({
	assets: z.array(z.object({ name: z.string() })),
	tag_name: z.string().min(1).max(100),
});

export interface ResolvedDownload {
	fileName: string;
	url: string;
	version: string;
}

function upstreamInvalid(what: string): ApiHttpError {
	return new ApiHttpError(
		502,
		"upstream_invalid",
		`${what} could not be read from its download site, try again later`
	);
}

/**
 * Looks up the newest build of a framework package or catalog entry
 * (AlliedModders drop folders, GitHub releases). Answers are cached for 30
 * minutes; the URL is always built here and checked against the allowlist.
 */
export class SourceModUpstream {
	private readonly drops = new LruCache<string>(16);
	private readonly fetchImpl: typeof fetch;
	private readonly github: JsonClient;
	private readonly userAgent: string;

	constructor(options: { fetch?: typeof fetch; userAgent: string }) {
		this.fetchImpl = options.fetch ?? fetch;
		this.userAgent = options.userAgent;
		this.github = new JsonClient({
			baseUrl: "https://api.github.com",
			cacheEntries: 64,
			fetch: options.fetch,
			headers: { "User-Agent": options.userAgent },
			name: "github",
		});
	}

	/** Text of an AlliedModders `*-latest-linux` file: the newest build's file name. */
	private async dropName(url: string): Promise<string> {
		const cached = this.drops.get(url);
		if (cached !== undefined) {
			return cached;
		}
		let text: string;
		try {
			const response = await this.fetchImpl(url, {
				headers: { "User-Agent": this.userAgent },
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});
			if (!response.ok) {
				throw new Error(`status ${response.status}`);
			}
			text = (await response.text()).trim();
		} catch (error) {
			log.warn("alliedmods lookup failed", { error: errorMessage(error), url });
			throw new ApiHttpError(
				502,
				"alliedmods_unavailable",
				"The AlliedModders download site could not be reached, try again later"
			);
		}
		this.drops.set(url, text, LATEST_TTL_MS);
		return text;
	}

	async resolve(source: PackageSource): Promise<ResolvedDownload> {
		let download: ResolvedDownload;
		if (source.kind === "alliedmods") {
			const fileName = await this.dropName(`${source.base}/${source.latest}`);
			const version = dropFileVersion(fileName, source.prefix);
			if (!version) {
				throw upstreamInvalid("The newest build");
			}
			download = { fileName, url: `${source.base}/${fileName}`, version };
		} else {
			const release = await this.github.get(
				`/repos/${source.repo}/releases/latest`,
				GithubRelease,
				LATEST_TTL_MS
			);
			const asset = release.assets.find((item) => source.asset.test(item.name));
			if (!asset) {
				throw upstreamInvalid("The newest release");
			}
			download = {
				fileName: asset.name,
				url: githubAssetUrl(source.repo, release.tag_name, asset.name),
				version: release.tag_name.replace(LEADING_V, ""),
			};
		}
		if (
			!(
				isAllowedSourceModUrl(download.url) &&
				isSafeArchiveName(download.fileName)
			)
		) {
			throw upstreamInvalid("The download");
		}
		return download;
	}

	/** The newest version, or null when it cannot be looked up right now. */
	async latestVersion(source: PackageSource): Promise<string | null> {
		try {
			return (await this.resolve(source)).version;
		} catch {
			return null;
		}
	}
}

type Hub = Pick<TunnelHub, "call">;

function isRpc(error: unknown, code: RpcError["code"]): boolean {
	return error instanceof RpcError && error.code === code;
}

/** The file RPCs of one server, with a cap on how many one request may run. */
export class RemoteFs {
	private readonly hub: Hub;
	private ops = 0;
	private readonly serverId: string;

	constructor(hub: Hub, serverId: string) {
		this.hub = hub;
		this.serverId = serverId;
	}

	private count(): void {
		this.ops += 1;
		if (this.ops > MAX_INSTALL_OPS) {
			throw new ApiHttpError(
				413,
				"too_large",
				"That download has too many files to install from the panel"
			);
		}
	}

	async list(path: string): Promise<FileEntry[]> {
		this.count();
		const { entries } = await this.hub.call(this.serverId, "fs.list", { path });
		return entries;
	}

	/** Entries of a folder, or none when it does not exist. */
	async listOrEmpty(path: string): Promise<FileEntry[]> {
		try {
			return await this.list(path);
		} catch (error) {
			if (isRpc(error, "not_found")) {
				return [];
			}
			throw error;
		}
	}

	/** "file", "directory" or "symlink"; null when nothing is there. */
	async typeOf(path: string): Promise<FileEntry["type"] | null> {
		this.count();
		try {
			return (await this.hub.call(this.serverId, "fs.stat", { path })).type;
		} catch (error) {
			if (isRpc(error, "not_found")) {
				return null;
			}
			throw error;
		}
	}

	async readTextOrNull(path: string): Promise<string | null> {
		this.count();
		try {
			const { content } = await this.hub.call(this.serverId, "fs.readText", {
				path,
			});
			return content;
		} catch (error) {
			if (isRpc(error, "not_found")) {
				return null;
			}
			throw error;
		}
	}

	async writeText(path: string, content: string): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.writeText", { content, path });
	}

	async rename(from: string, to: string): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.rename", { from, to });
	}

	async delete(paths: string[]): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.delete", { paths });
	}

	/** Delete one path; true when it existed. */
	async deleteIfExists(path: string): Promise<boolean> {
		try {
			await this.delete([path]);
			return true;
		} catch (error) {
			if (isRpc(error, "not_found")) {
				return false;
			}
			throw error;
		}
	}

	async chmod(path: string, mode: string): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.chmod", { mode, path });
	}

	async pull(path: string, url: string): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.pull", { path, url });
	}

	async extract(path: string, destination: string): Promise<void> {
		this.count();
		await this.hub.call(this.serverId, "fs.extract", { destination, path });
	}

	/** Send a console command; false when the game is not running. */
	async command(command: string): Promise<boolean> {
		try {
			await this.hub.call(this.serverId, "console.command", { command });
			return true;
		} catch (error) {
			if (isRpc(error, "not_running") || isRpc(error, "agent_offline")) {
				return false;
			}
			throw error;
		}
	}
}

export interface MergeRules {
	/** An existing file at this path stays as it is. */
	keep: (destPath: string) => boolean;
	/** An existing folder at this path is replaced as a whole. */
	replace: (destPath: string) => boolean;
}

export interface MergeResult {
	/** Existing files that were left as they are. */
	kept: string[];
	/** Paths put in place; folders moved as a whole end with `/`. */
	moved: string[];
	/** Entries with no place on the server (a file where a folder is, or the reverse). */
	skipped: string[];
}

async function inParallel<T>(
	items: readonly T[],
	workers: number,
	run: (item: T) => Promise<void>
): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const item = items[next] as T;
			next += 1;
			await run(item);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(workers, items.length) }, worker)
	);
}

/**
 * Whether folder `to` can be swapped for the staged one: both hold only
 * files, the staged one has every file of `to`, and none of them is kept.
 */
function replacesWhole(
	source: readonly FileEntry[],
	dest: readonly FileEntry[],
	to: string,
	rules: MergeRules
): boolean {
	if (dest.length === 0) {
		return false;
	}
	const names = new Set(source.map((entry) => entry.name));
	return (
		source.every((entry) => entry.type === "file") &&
		dest.every(
			(entry) =>
				entry.type === "file" &&
				names.has(entry.name) &&
				!rules.keep(joinRel(to, entry.name))
		)
	);
}

/**
 * Move the content of staged folder `from` into existing folder `to`
 * ("" = the data root). What is missing at the destination is moved as a
 * whole (one rename per file or folder), existing files are replaced
 * unless `rules.keep` says no, and existing folders are merged entry by
 * entry so files of other plugins stay.
 */
export async function mergeDir(
	fs: RemoteFs,
	from: string,
	to: string,
	rules: MergeRules,
	result: MergeResult,
	top = true
): Promise<void> {
	const source = (await fs.list(from)).filter(
		(entry) => entry.type !== "symlink"
	);
	if (source.length === 0) {
		return;
	}
	const dest = await fs.listOrEmpty(to);
	if (!top && replacesWhole(source, dest, to, rules)) {
		await fs.delete([to]);
		await fs.rename(from, to);
		result.moved.push(...source.map((entry) => joinRel(to, entry.name)));
		return;
	}
	const existing = new Map(dest.map((entry) => [entry.name, entry.type]));
	const overwrite: FileEntry[] = [];
	for (const entry of source) {
		const destPath = joinRel(to, entry.name);
		const found = existing.get(entry.name);
		if (found === undefined) {
			await fs.rename(entry.path, destPath);
			result.moved.push(entry.type === "directory" ? `${destPath}/` : destPath);
		} else if (found !== entry.type) {
			result.skipped.push(destPath);
		} else if (entry.type === "file") {
			if (rules.keep(destPath)) {
				result.kept.push(destPath);
			} else {
				overwrite.push(entry);
			}
		} else if (rules.replace(destPath)) {
			await fs.delete([destPath]);
			await fs.rename(entry.path, destPath);
			result.moved.push(`${destPath}/`);
		} else {
			await mergeDir(fs, entry.path, destPath, rules, result, false);
		}
	}
	for (let index = 0; index < overwrite.length; index += DELETE_BATCH) {
		await fs.delete(
			overwrite
				.slice(index, index + DELETE_BATCH)
				.map((entry) => joinRel(to, entry.name))
		);
	}
	await inParallel(overwrite, RENAME_WORKERS, (entry) =>
		fs.rename(entry.path, joinRel(to, entry.name))
	);
	result.moved.push(...overwrite.map((entry) => joinRel(to, entry.name)));
}

function rulesFor(
	target: SourceModTarget,
	mode: "framework" | "plugin"
): MergeRules {
	const owned = new Set(mode === "framework" ? frameworkOwnedDirs(target) : []);
	return {
		keep: (path) => isUserConfigPath(path, target),
		replace: (path) => owned.has(path),
	};
}

/**
 * Keep a customer's choice of which plugins are on: when the server has a
 * plugin in `disabled`, the staged copy goes to `disabled` too, and the
 * reverse. Best effort.
 */
async function followPluginChoices(
	fs: RemoteFs,
	stagedPlugins: string,
	target: SourceModTarget
): Promise<void> {
	const stagedDisabled = joinRel(stagedPlugins, "disabled");
	const isPlugin = (entry: FileEntry) => isPluginEntry(entry, target.framework);
	const staged = (await fs.listOrEmpty(stagedPlugins)).filter(isPlugin);
	const stagedOff = (await fs.listOrEmpty(stagedDisabled)).filter(isPlugin);
	if (staged.length === 0 && stagedOff.length === 0) {
		return;
	}
	const on = new Set(
		(await fs.listOrEmpty(target.pluginsDir))
			.filter(isPlugin)
			.map((entry) => entry.name)
	);
	const off = new Set(
		(await fs.listOrEmpty(target.disabledDir))
			.filter(isPlugin)
			.map((entry) => entry.name)
	);
	const move = async (entry: FileEntry, toDir: string) => {
		try {
			await fs.rename(entry.path, joinRel(toDir, entry.name));
		} catch (error) {
			if (!isRpc(error, "already_exists")) {
				throw error;
			}
		}
	};
	for (const entry of staged) {
		if (off.has(entry.name) && !on.has(entry.name)) {
			await move(entry, stagedDisabled);
		}
	}
	for (const entry of stagedOff) {
		if (on.has(entry.name) && !off.has(entry.name)) {
			await move(entry, stagedPlugins);
		}
	}
}

/** Where the plugins folder of an unpacked archive is, by layout. */
function stagedPluginsDir(
	root: string,
	layout: "addons" | "framework" | "game" | "loose",
	target: SourceModTarget
): string | null {
	const folder = target.frameworkDir.split("/").at(-1) ?? "";
	switch (layout) {
		case "game":
			return joinRel(root, "addons", folder, "plugins");
		case "addons":
			return joinRel(root, folder, "plugins");
		case "framework":
			return joinRel(root, "plugins");
		default:
			return null;
	}
}

interface StagedMerge extends MergeResult {
	/** Top-level folders of the archive that have no place on this server. */
	skippedParts: string[];
}

/** The folder of an unpacked archive that holds a known layout, and which one. */
async function locateLayout(
	fs: RemoteFs,
	stage: string,
	target: SourceModTarget
): Promise<{
	entries: FileEntry[];
	layout: "addons" | "framework" | "game" | "loose";
	root: string;
}> {
	let root = stage;
	let entries = await fs.list(root);
	let layout = detectArchiveLayout(entries, target.framework);
	for (
		let depth = 0;
		layout === "wrapped" && depth < MAX_WRAP_DEPTH;
		depth += 1
	) {
		const wrapper = entries.find((entry) => entry.type === "directory");
		if (!wrapper) {
			break;
		}
		root = wrapper.path;
		entries = await fs.list(root);
		layout = detectArchiveLayout(entries, target.framework);
	}
	if (layout === null || layout === "wrapped") {
		throw upstreamInvalid("The layout of the download");
	}
	return { entries, layout, root };
}

/** Put one top-level entry of an unpacked archive at its destination. */
async function placeEntry(
	fs: RemoteFs,
	from: string,
	move: { to: string; type: "directory" | "file" },
	rules: MergeRules,
	result: MergeResult
): Promise<void> {
	const found = move.to === "" ? "directory" : await fs.typeOf(move.to);
	if (found === null) {
		await fs.rename(from, move.to);
		result.moved.push(move.type === "directory" ? `${move.to}/` : move.to);
	} else if (found !== move.type) {
		result.skipped.push(move.to);
	} else if (move.type === "directory") {
		await mergeDir(fs, from, move.to, rules, result);
	} else if (rules.keep(move.to)) {
		result.kept.push(move.to);
	} else {
		await fs.delete([move.to]);
		await fs.rename(from, move.to);
		result.moved.push(move.to);
	}
}

/** Put an unpacked archive in place according to its layout. */
export async function mergeStaged(
	fs: RemoteFs,
	stage: string,
	target: SourceModTarget,
	rules: MergeRules
): Promise<StagedMerge> {
	const { entries, layout, root } = await locateLayout(fs, stage, target);
	const plan = planLayout(layout, entries, target);
	if (plan.moves.length === 0) {
		throw badRequest(
			"Nothing in that download can be installed on this server"
		);
	}
	const staged = stagedPluginsDir(root, layout, target);
	if (staged) {
		await followPluginChoices(fs, staged, target);
	}
	const result: StagedMerge = {
		kept: [],
		moved: [],
		skipped: [],
		skippedParts: plan.skipped.filter((name) =>
			entries.some((entry) => entry.name === name && entry.type === "directory")
		),
	};
	for (const move of plan.moves) {
		await placeEntry(fs, joinRel(root, move.from), move, rules, result);
	}
	return result;
}

/**
 * Download an archive into a staging folder on the data volume, unpack it
 * there and hand the unpacked folder to `run`. The staging folder is
 * always deleted afterwards.
 */
async function withStage<T>(
	fs: RemoteFs,
	download: ResolvedDownload,
	run: (stage: string) => Promise<T>
): Promise<T> {
	const dir = `.alchemy-mods-${randomBytes(6).toString("hex")}`;
	const archive = joinRel(dir, download.fileName);
	try {
		await fs.pull(archive, download.url);
		await fs.extract(archive, joinRel(dir, "stage"));
		return await run(joinRel(dir, "stage"));
	} finally {
		await fs.deleteIfExists(dir).catch((error: unknown) => {
			log.warn("staging folder not removed", {
				dir,
				error: errorMessage(error),
			});
		});
	}
}

function statePath(target: SourceModTarget): string {
	return joinRel(target.addonsDir, SOURCE_MOD_STATE_FILE);
}

async function readState(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<SourceModState> {
	return parseSourceModState(await fs.readTextOrNull(statePath(target)));
}

async function writeState(
	fs: RemoteFs,
	target: SourceModTarget,
	state: SourceModState
): Promise<void> {
	await fs.writeText(
		statePath(target),
		`${JSON.stringify(state, null, "\t")}\n`
	);
}

/** Names of the folders in the addons folder. */
async function addonFolders(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<Set<string>> {
	return new Set(
		(await fs.listOrEmpty(target.addonsDir))
			.filter((entry) => entry.type === "directory")
			.map((entry) => entry.name)
	);
}

function frameworkInstalled(
	folders: ReadonlySet<string>,
	target: SourceModTarget
): boolean {
	return FRAMEWORK_PACKAGES[target.framework].every((pkg) =>
		folders.has(pkg.marker)
	);
}

/** 409 unless the framework is on the server. */
async function requireFramework(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<void> {
	if (!frameworkInstalled(await addonFolders(fs, target), target)) {
		throw conflict(
			`Install ${FRAMEWORK_NAMES[target.framework]} first`,
			"framework_missing"
		);
	}
}

async function listPlugins(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<SourcePlugin[]> {
	const [on, off] = await Promise.all([
		fs.listOrEmpty(target.pluginsDir),
		fs.listOrEmpty(target.disabledDir),
	]);
	const toPlugin = (entry: FileEntry, disabled: boolean): SourcePlugin => ({
		disabled,
		modifiedAt: entry.modifiedAt,
		name: entry.name,
		path: entry.path,
		sizeBytes: entry.size,
	});
	const isPlugin = (entry: FileEntry) => isPluginEntry(entry, target.framework);
	return [
		...on.filter(isPlugin).map((entry) => toPlugin(entry, false)),
		...off.filter(isPlugin).map((entry) => toPlugin(entry, true)),
	].sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export interface SourceModDeps {
	hub: Hub;
	now?: () => number;
	serverId: string;
	upstream: SourceModUpstream;
}

/** Everything the Mods tab shows for a Source game. */
export async function sourceModStatus(
	deps: SourceModDeps,
	gameId: GameId,
	target: SourceModTarget
): Promise<SourceModsResponse> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const [folders, state, latest] = await Promise.all([
		addonFolders(fs, target),
		readState(fs, target),
		Promise.all(
			FRAMEWORK_PACKAGES[target.framework].map((pkg) =>
				deps.upstream.latestVersion(pkg.source)
			)
		),
	]);
	const packages = FRAMEWORK_PACKAGES[target.framework].map((pkg, index) => {
		const installed = folders.has(pkg.marker);
		return {
			id: pkg.id,
			installed,
			latestVersion: latest[index] ?? null,
			name: pkg.name,
			version: installed ? (state.packages[pkg.id]?.version ?? null) : null,
		};
	});
	const installed = packages.every((pkg) => pkg.installed);
	return {
		catalog: catalogFor(gameId, target).map((entry) => ({
			description: entry.description,
			homepage: entry.homepage,
			id: entry.id,
			installedVersion: state.plugins[entry.id]?.version ?? null,
			kind: entry.kind,
			licence: entry.licence,
			name: entry.name,
		})),
		framework: {
			installed,
			name: FRAMEWORK_NAMES[target.framework],
			packages,
			updateAvailable: packages.some(
				(pkg) =>
					pkg.installed &&
					pkg.version !== null &&
					pkg.latestVersion !== null &&
					pkg.version !== pkg.latestVersion
			),
		},
		plugins: installed ? await listPlugins(fs, target) : [],
		reason: null,
		target,
	};
}

/** CS2: list Metamod in gameinfo.gi and keep it there across game updates. */
async function enableMetamodOnCs2(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<string[]> {
	const notes: string[] = [];
	const gameInfoPath = joinRel(target.gameDir ?? "", CS2_GAMEINFO_FILE);
	const gameInfo = await fs.readTextOrNull(gameInfoPath);
	const patched = gameInfo === null ? null : patchGameInfo(gameInfo);
	if (gameInfo === null) {
		notes.push(
			"The game files are not on the server yet. Metamod is switched on the next time the server starts."
		);
	} else if (patched === null) {
		notes.push(
			"gameinfo.gi does not look as expected, so Metamod was not switched on in it. Add the line by hand from the Files tab."
		);
	} else if (patched.changed) {
		await fs.writeText(gameInfoPath, patched.content);
	}
	const hook = await fs.readTextOrNull(CS2_PRE_HOOK_FILE);
	const next = withMetamodHook(hook);
	if (next !== hook) {
		await fs.writeText(CS2_PRE_HOOK_FILE, next);
		if (hook === null) {
			await fs.chmod(CS2_PRE_HOOK_FILE, "755");
		}
	}
	return notes;
}

async function disableMetamodOnCs2(
	fs: RemoteFs,
	target: SourceModTarget
): Promise<void> {
	const gameInfoPath = joinRel(target.gameDir ?? "", CS2_GAMEINFO_FILE);
	const gameInfo = await fs.readTextOrNull(gameInfoPath);
	if (gameInfo !== null) {
		const next = unpatchGameInfo(gameInfo);
		if (next !== gameInfo) {
			await fs.writeText(gameInfoPath, next);
		}
	}
	const hook = await fs.readTextOrNull(CS2_PRE_HOOK_FILE);
	if (hook !== null) {
		const next = withoutMetamodHook(hook);
		if (next !== hook) {
			await fs.writeText(CS2_PRE_HOOK_FILE, next);
		}
	}
}

/**
 * Install the framework, or update it to the newest build. Customer
 * configuration is kept, and a plugin that was switched off stays off.
 */
export async function installFramework(
	deps: SourceModDeps,
	target: SourceModTarget
): Promise<InstallSourceFrameworkResponse> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const packages = FRAMEWORK_PACKAGES[target.framework];
	// Look everything up first: a download site that is down must not leave
	// half a framework on the server.
	const downloads = await Promise.all(
		packages.map((pkg) => deps.upstream.resolve(pkg.source))
	);
	const state = await readState(fs, target);
	const rules = rulesFor(target, "framework");
	const notes: string[] = [];
	const installed: InstallSourceFrameworkResponse["packages"] = [];
	for (const [index, pkg] of packages.entries()) {
		const download = downloads[index] as ResolvedDownload;
		const merged = await withStage(fs, download, (stage) =>
			mergeStaged(fs, stage, target, rules)
		);
		if (merged.kept.length > 0) {
			notes.push(
				`${pkg.name}: your settings were kept (${merged.kept.length} config ${merged.kept.length === 1 ? "file" : "files"}).`
			);
		}
		for (const part of merged.skippedParts) {
			notes.push(
				`${pkg.name}: the ${part} folder was left out, because this server's data does not include it.`
			);
		}
		state.packages[pkg.id] = {
			installedAt: (deps.now ?? Date.now)(),
			version: download.version,
		};
		installed.push({ id: pkg.id, name: pkg.name, version: download.version });
	}
	if (target.framework === "counterstrikesharp") {
		notes.push(...(await enableMetamodOnCs2(fs, target)));
	}
	await writeState(fs, target, state);
	return { notes, packages: installed, restartRequired: true };
}

/** Delete the framework, its plugins and its configuration. */
export async function removeFramework(
	deps: SourceModDeps,
	target: SourceModTarget
): Promise<void> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	for (const path of frameworkRemovalPaths(target)) {
		await fs.deleteIfExists(path);
	}
	if (target.framework === "counterstrikesharp") {
		await disableMetamodOnCs2(fs, target);
	}
}

/** Install or update one catalog entry. */
export async function installCatalogPlugin(
	deps: SourceModDeps,
	gameId: GameId,
	target: SourceModTarget,
	catalogId: string
): Promise<InstallSourcePluginResponse> {
	const entry = catalogFor(gameId, target).find(
		(item) => item.id === catalogId
	);
	if (!entry) {
		throw notFound("That entry is not in the catalog for this game");
	}
	const fs = new RemoteFs(deps.hub, deps.serverId);
	await requireFramework(fs, target);
	const download = await deps.upstream.resolve({
		asset: entry.asset,
		kind: "github",
		repo: entry.repo,
	});
	const merged = await withStage(fs, download, (stage) =>
		mergeStaged(fs, stage, target, rulesFor(target, "plugin"))
	);
	const state = await readState(fs, target);
	// Files of an earlier version stay on the list, so a removal still finds them.
	const files = [
		...new Set([...merged.moved, ...(state.plugins[entry.id]?.files ?? [])]),
	].slice(0, MAX_RECORDED_FILES);
	state.plugins[entry.id] = {
		files,
		installedAt: (deps.now ?? Date.now)(),
		version: download.version,
	};
	await writeState(fs, target, state);
	return {
		catalogId: entry.id,
		files: merged.moved.length,
		kept: merged.kept,
		name: entry.name,
		restartRequired: true,
		skipped: merged.skippedParts,
		version: download.version,
	};
}

/**
 * Delete the files a catalog install put in place. Configuration files
 * stay, and every recorded path is checked again before it is deleted.
 */
export async function removeCatalogPlugin(
	deps: SourceModDeps,
	target: SourceModTarget,
	catalogId: string
): Promise<{ removed: number }> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const state = await readState(fs, target);
	const record = state.plugins[catalogId];
	if (!record) {
		throw notFound("That entry was not installed from the panel");
	}
	const paths = new Set<string>();
	for (const recorded of record.files) {
		if (!isRemovablePluginPath(recorded, target)) {
			continue;
		}
		const path = recorded.replace(TRAILING_SLASHES, "");
		paths.add(path);
		// A plugin that was switched off since lives in the disabled folder.
		const slash = path.lastIndexOf("/");
		if (path.slice(0, slash) === target.pluginsDir) {
			paths.add(joinRel(target.disabledDir, path.slice(slash + 1)));
		}
	}
	let removed = 0;
	await inParallel([...paths], RENAME_WORKERS, async (path) => {
		if (await fs.deleteIfExists(path)) {
			removed += 1;
		}
	});
	Reflect.deleteProperty(state.plugins, catalogId);
	await writeState(fs, target, state);
	return { removed };
}

function assertPluginName(name: string, target: SourceModTarget): void {
	if (!isSafePluginName(name, target.framework)) {
		throw badRequest("That is not a plugin name");
	}
}

/** Switch a plugin off (move it to `disabled`) or back on. */
export async function togglePlugin(
	deps: SourceModDeps,
	target: SourceModTarget,
	input: { disabled: boolean; name: string }
): Promise<void> {
	assertPluginName(input.name, target);
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const on = joinRel(target.pluginsDir, input.name);
	const off = joinRel(target.disabledDir, input.name);
	await fs.rename(input.disabled ? on : off, input.disabled ? off : on);
}

/** Delete a plugin, wherever it sits. Its configuration is not touched. */
export async function removePlugin(
	deps: SourceModDeps,
	target: SourceModTarget,
	name: string
): Promise<void> {
	assertPluginName(name, target);
	const fs = new RemoteFs(deps.hub, deps.serverId);
	const [on, off] = await Promise.all([
		fs.deleteIfExists(joinRel(target.pluginsDir, name)),
		fs.deleteIfExists(joinRel(target.disabledDir, name)),
	]);
	if (!(on || off)) {
		throw notFound("That plugin is not on the server");
	}
}

/** Tell a running server to load plugin changes; false when it cannot. */
export function refreshPlugins(
	deps: SourceModDeps,
	target: SourceModTarget
): Promise<boolean> {
	const command = REFRESH_PLUGINS_COMMAND[target.framework];
	return command
		? new RemoteFs(deps.hub, deps.serverId).command(command)
		: Promise.resolve(false);
}

function adminsPath(target: SourceModTarget): string {
	return joinRel(
		target.frameworkDir,
		"configs",
		target.framework === "sourcemod" ? "admins_simple.ini" : "admins.json"
	);
}

interface AdminFile {
	admins: SourceAdmin[];
	/** Writes the file with these admins and the unmanaged rest. */
	serialize: (admins: readonly SourceAdmin[]) => string;
	unmanaged: number;
}

function parseAdminFile(text: string, target: SourceModTarget): AdminFile {
	if (target.framework === "sourcemod") {
		const { admins, other } = parseAdminsSimple(text);
		return {
			admins,
			serialize: (next) => serializeAdminsSimple(next, other),
			unmanaged: other.filter((line) => !COMMENT_LINE.test(line)).length,
		};
	}
	const parsed = parseCssAdmins(text);
	if (!parsed) {
		throw conflict(
			"admins.json is not valid JSON. Fix it in the Files tab, then try again.",
			"admins_unreadable"
		);
	}
	return {
		admins: parsed.admins,
		serialize: (next) => serializeCssAdmins(next, parsed.other),
		unmanaged: Object.keys(parsed.other).length,
	};
}

export async function readAdmins(
	deps: SourceModDeps,
	target: SourceModTarget
): Promise<SourceAdminsResponse> {
	const fs = new RemoteFs(deps.hub, deps.serverId);
	await requireFramework(fs, target);
	const path = adminsPath(target);
	const file = parseAdminFile((await fs.readTextOrNull(path)) ?? "", target);
	return { admins: file.admins, path, unmanaged: file.unmanaged };
}

/** Replace the admins the panel manages; everything else in the file stays. */
export async function saveAdmins(
	deps: SourceModDeps,
	target: SourceModTarget,
	admins: readonly SourceAdmin[]
): Promise<SaveSourceAdminsResponse> {
	if (admins.length > MAX_SOURCE_ADMINS) {
		throw badRequest(`At most ${MAX_SOURCE_ADMINS} admins`);
	}
	const seen = new Set<string>();
	for (const admin of admins) {
		const problem = sourceAdminProblem(admin, target.framework);
		if (problem) {
			throw badRequest(problem);
		}
		if (seen.has(admin.steamId64)) {
			throw badRequest(`${admin.steamId64} is listed twice`);
		}
		seen.add(admin.steamId64);
	}
	const fs = new RemoteFs(deps.hub, deps.serverId);
	await requireFramework(fs, target);
	const path = adminsPath(target);
	const file = parseAdminFile((await fs.readTextOrNull(path)) ?? "", target);
	await fs.writeText(path, file.serialize(admins));
	const command = RELOAD_ADMINS_COMMAND[target.framework];
	const reloaded = command ? await fs.command(command) : false;
	return { admins: [...admins], path, reloaded, unmanaged: file.unmanaged };
}
