import { toObjectId } from "@alchemy/db/ids";
import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import {
	DATAPACK_LOADER,
	DATAPACK_PART_SUFFIX,
	type DatapackTarget,
	datapackFile,
	datapackTargetFor,
	datapackUnsupportedReason,
	type InstalledDatapack,
	isDatapackCompatible,
	isDatapackEntry,
	safeDatapackFileName,
} from "@alchemy/shared/datapacks";
import {
	isAllowedModDownloadUrl,
	MAX_MOD_FILE_BYTES,
	type ModVersion,
} from "@alchemy/shared/mods";
import type { FileEntry } from "@alchemy/shared/protocol";

import { ApiHttpError, badRequest, conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import type { ModrinthClient } from "./modrinth";
import { effectiveVariables, remoteSha1 } from "./mods";

/**
 * Datapacks (parity gap 21): Modrinth datapacks into the active world's
 * `datapacks` folder. Same download checks as mods: the file must come
 * from cdn.modrinth.com (`isAllowedModDownloadUrl`), fit
 * `MAX_MOD_FILE_BYTES`, and the agent's `fs.pull` keeps its own guards.
 * On top, the downloaded zip's sha1 is checked against Modrinth's before
 * it is renamed into place.
 */

const log = createLogger("datapacks");

/** Unknown zips up to this size are identified by sha1 (best effort, like mods). */
const IDENTIFY_MAX_BYTES = 50 * 1024 * 1024;
const IDENTIFY_MAX_FILES = 10;
const ZIP_SUFFIX = /\.zip$/i;
const SHA1_HEX = /^[\da-f]{40}$/i;

type ServerVariables = Pick<GameServerFields, "gameId" | "variables">;
type Hub = Pick<TunnelHub, "call">;

/** The server's datapack target, or null (other game, unsafe world name). */
export async function datapackTargetOf(
	modrinth: Pick<ModrinthClient, "latestRelease">,
	server: ServerVariables
): Promise<DatapackTarget | null> {
	if (server.gameId !== "minecraft-java") {
		return null;
	}
	return datapackTargetFor(
		server.gameId,
		effectiveVariables(server),
		await modrinth.latestRelease()
	);
}

/** The server's datapack target, or 409 `datapacks_unsupported`. */
export async function requireDatapackTarget(
	modrinth: Pick<ModrinthClient, "latestRelease">,
	server: ServerVariables
): Promise<DatapackTarget> {
	const target = await datapackTargetOf(modrinth, server);
	if (!target) {
		throw conflict(
			datapackUnsupportedReason(server.gameId),
			"datapacks_unsupported"
		);
	}
	return target;
}

/** Versions of a datapack project for the target, newest release first. */
export function datapackVersions(
	modrinth: Pick<ModrinthClient, "versions">,
	projectId: string,
	target: DatapackTarget
): Promise<ModVersion[]> {
	return modrinth.versions(projectId, {
		gameVersion: target.gameVersion,
		loaders: [DATAPACK_LOADER],
	});
}

export interface DatapackInstallPlan {
	file: { filename: string; sha1: string; size: number; url: string };
	/** Final path, relative to the data root. */
	path: string;
	projectTitle: string;
	/** Path of the file this install replaces (update), when it differs from `path`. */
	replaces: string | null;
	version: ModVersion;
}

/** Resolve what to install and validate it before anything reaches the VM. */
export async function planDatapackInstall(
	modrinth: Pick<ModrinthClient, "project" | "version" | "versions">,
	target: DatapackTarget,
	input: { projectId: string; replaces?: string; versionId?: string }
): Promise<DatapackInstallPlan> {
	const project = await modrinth.project(input.projectId);
	const mcLabel = target.gameVersion
		? ` Minecraft ${target.gameVersion}`
		: " this server";
	let version: ModVersion;
	if (input.versionId) {
		version = await modrinth.version(input.versionId);
		if (version.projectId !== project.id) {
			throw badRequest("That version belongs to a different project");
		}
		if (!isDatapackCompatible(version, target)) {
			throw badRequest(`That version is not a datapack for${mcLabel}`);
		}
	} else {
		const [newest] = await datapackVersions(modrinth, project.id, target);
		if (!newest) {
			throw notFound(`${project.title} has no datapack for${mcLabel}`);
		}
		version = newest;
	}
	const file = datapackFile(version);
	if (!file) {
		throw badRequest("That version has no datapack zip to download");
	}
	if (!isAllowedModDownloadUrl(file.url)) {
		throw badRequest("Only files hosted on cdn.modrinth.com can be installed");
	}
	if (file.size > MAX_MOD_FILE_BYTES) {
		throw new ApiHttpError(413, "too_large", "That file is too large");
	}
	if (!SHA1_HEX.test(file.sha1)) {
		throw badRequest(
			"Modrinth gives no checksum for that file, so it can't be checked after download"
		);
	}
	const name = safeDatapackFileName(file.filename);
	if (!name) {
		throw badRequest("Only .zip datapacks can be installed");
	}
	const path = `${target.directory}/${name}`;
	const replaces = input.replaces
		? `${target.directory}/${input.replaces}`
		: null;
	return {
		file: { filename: name, sha1: file.sha1, size: file.size, url: file.url },
		path,
		projectTitle: project.title,
		replaces: replaces && replaces !== path ? replaces : null,
		version,
	};
}

/** `fs.delete` that treats a missing path as done. */
async function deleteIfPresent(
	hub: Hub,
	serverId: string,
	path: string
): Promise<void> {
	try {
		await hub.call(serverId, "fs.delete", { paths: [path] });
	} catch (error) {
		if (!(error instanceof RpcError && error.code === "not_found")) {
			throw error;
		}
	}
}

/**
 * Download the planned zip next to its final name, check its sha1, then
 * move it into place (and drop the file it replaces) and record it.
 */
export async function installDatapack(
	deps: { hub: Hub; serverId: string; userId: string },
	plan: DatapackInstallPlan
): Promise<InstalledDatapack> {
	const { hub, serverId } = deps;
	const part = `${plan.path}${DATAPACK_PART_SUFFIX}`;
	try {
		await hub.call(
			serverId,
			"fs.pull",
			{ path: part, url: plan.file.url },
			{ timeoutMs: rpcTimeoutFor("fs.pull") }
		);
		const actual = await remoteSha1(hub, serverId, part);
		if (actual !== plan.file.sha1.toLowerCase()) {
			throw new ApiHttpError(
				502,
				"download_mismatch",
				"The downloaded file did not match Modrinth's checksum. Nothing was installed, try again."
			);
		}
		await deleteIfPresent(hub, serverId, plan.path);
		await hub.call(serverId, "fs.rename", { from: part, to: plan.path });
	} catch (error) {
		await deleteIfPresent(hub, serverId, part).catch((cleanup: unknown) =>
			log.warn("datapack part cleanup failed", {
				error: errorMessage(cleanup),
				serverId,
			})
		);
		throw error;
	}
	if (plan.replaces) {
		await deleteIfPresent(hub, serverId, plan.replaces);
		await InstalledModRecord.deleteMany({
			path: plan.replaces,
			serverId: toObjectId(serverId),
		}).exec();
	}
	const record = {
		projectId: plan.version.projectId,
		title: plan.projectTitle,
		versionId: plan.version.id,
		versionNumber: plan.version.versionNumber,
	};
	await InstalledModRecord.findOneAndUpdate(
		{ path: plan.path, serverId: toObjectId(serverId) },
		{
			$set: {
				...record,
				installedBy: deps.userId,
				sha1: plan.file.sha1,
				source: "modrinth",
			},
		},
		{ upsert: true }
	).exec();
	return {
		fileName: plan.file.filename,
		folder: false,
		modifiedAt: Date.now(),
		modrinth: record,
		path: plan.path,
		sizeBytes: plan.file.size,
	};
}

/** Remove one datapack (zip or folder) and its install record. */
export async function removeDatapack(
	deps: { hub: Hub; serverId: string },
	target: DatapackTarget,
	fileName: string
): Promise<string> {
	const path = `${target.directory}/${fileName}`;
	await deps.hub.call(deps.serverId, "fs.delete", { paths: [path] });
	await InstalledModRecord.deleteMany({
		path,
		serverId: toObjectId(deps.serverId),
	}).exec();
	return path;
}

interface RecordLean {
	path: string;
	projectId: string;
	title: string;
	versionId: string;
	versionNumber: string;
}

/** Zips and folders in the world's datapacks folder, joined with install records. */
export async function listInstalledDatapacks(
	deps: {
		hub: Hub;
		modrinth: Pick<ModrinthClient, "project" | "versionsByHash">;
		serverId: string;
	},
	target: DatapackTarget
): Promise<InstalledDatapack[]> {
	let entries: FileEntry[];
	try {
		({ entries } = await deps.hub.call(deps.serverId, "fs.list", {
			path: target.directory,
		}));
	} catch (error) {
		if (error instanceof RpcError && error.code === "not_found") {
			return [];
		}
		throw error;
	}
	const packs = entries.filter(isDatapackEntry);
	const records =
		packs.length === 0
			? []
			: await InstalledModRecord.find({
					path: { $in: packs.map((entry) => entry.path) },
					serverId: toObjectId(deps.serverId),
				})
					.lean<RecordLean[]>()
					.exec();
	const byPath = new Map(records.map((record) => [record.path, record]));
	const datapacks: InstalledDatapack[] = packs.map((entry) => {
		const record = byPath.get(entry.path);
		const folder = entry.type === "directory";
		return {
			fileName: entry.name,
			folder,
			modifiedAt: entry.modifiedAt,
			modrinth: record
				? {
						projectId: record.projectId,
						title: record.title,
						versionId: record.versionId,
						versionNumber: record.versionNumber,
					}
				: null,
			path: entry.path,
			sizeBytes: folder ? 0 : entry.size,
		};
	});
	await identifyUnknown(deps, datapacks);
	return datapacks.sort((a, b) => a.fileName.localeCompare(b.fileName));
}

/** Best effort: match up to 10 unknown zips (uploaded by hand) on Modrinth by sha1. */
async function identifyUnknown(
	deps: {
		hub: Hub;
		modrinth: Pick<ModrinthClient, "project" | "versionsByHash">;
		serverId: string;
	},
	datapacks: InstalledDatapack[]
): Promise<void> {
	const unknown = datapacks
		.filter(
			(pack) =>
				!(pack.folder || pack.modrinth) &&
				ZIP_SUFFIX.test(pack.fileName) &&
				pack.sizeBytes <= IDENTIFY_MAX_BYTES
		)
		.slice(0, IDENTIFY_MAX_FILES);
	if (unknown.length === 0) {
		return;
	}
	try {
		const hashes = new Map<string, InstalledDatapack>();
		for (const pack of unknown) {
			hashes.set(await remoteSha1(deps.hub, deps.serverId, pack.path), pack);
		}
		const versions = await deps.modrinth.versionsByHash([...hashes.keys()]);
		for (const [sha1, version] of Object.entries(versions)) {
			const pack = hashes.get(sha1);
			if (!(pack && version.loaders.includes(DATAPACK_LOADER))) {
				continue;
			}
			const project = await deps.modrinth.project(version.projectId);
			pack.modrinth = {
				projectId: version.projectId,
				title: project.title,
				versionId: version.id,
				versionNumber: version.versionNumber,
			};
		}
	} catch (error) {
		log.debug("datapack identification skipped", {
			error: errorMessage(error),
			serverId: deps.serverId,
		});
	}
}
