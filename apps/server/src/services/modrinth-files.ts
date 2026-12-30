import { createHash } from "node:crypto";
import {
	isAllowedModDownloadUrl,
	MAX_MOD_FILE_BYTES,
	type ModrinthRef,
	type ModVersion,
} from "@alchemy/shared/mods";
import { FILE_CHUNK_BYTES, type FileEntry } from "@alchemy/shared/protocol";

import { ApiHttpError, badRequest, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { LruCache } from "../lib/lru-cache";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError } from "../tunnel/rpc";
import type { ModrinthClient } from "./modrinth";

/**
 * What mods (`./mods`) and datapacks (`./datapacks`) do the same way with
 * Modrinth files: pick and check the version to install, check the
 * download before the VM fetches it, list a folder on the VM, and identify
 * files uploaded by hand by their sha1. A fix here reaches both.
 */

const log = createLogger("modrinth-files");

/** Unknown files up to this size are identified by sha1 (best effort). */
export const IDENTIFY_MAX_BYTES = 50 * 1024 * 1024;
/** At most this many unknown files are identified per listing. */
export const IDENTIFY_MAX_FILES = 10;

/**
 * Time allowed per `fs.readChunk` when a request reads a file back to hash
 * it: one chunk a second is a slow tunnel (about 4 Mbit/s).
 */
const HASH_READ_MS_PER_CHUNK = 1000;

type Hub = Pick<TunnelHub, "call">;

const SHA1_TTL_MS = 24 * 60 * 60_000;
/** sha1 of files that were read back before, by server, path, size and mtime. */
const knownSha1 = new LruCache<string>(5000);

/**
 * How much longer a request must stay open to hash a file of this size
 * with {@link remoteDigest}, on top of the download itself.
 */
export function remoteSha1TimeoutMs(sizeBytes: number): number {
	const chunks = Math.max(1, Math.ceil(sizeBytes / FILE_CHUNK_BYTES));
	return chunks * HASH_READ_MS_PER_CHUNK;
}

/** sha1 of a file on the VM, streamed with `fs.readChunk`. */
export function remoteSha1(
	hub: Hub,
	serverId: string,
	path: string
): Promise<string> {
	return remoteDigest(hub, serverId, path, "sha1");
}

/**
 * Hex digest of a file on the VM, streamed with `fs.readChunk`. Also used
 * by the SourceMod catalog (sha256) to check a download before it is used.
 */
export async function remoteDigest(
	hub: Hub,
	serverId: string,
	path: string,
	algorithm: "sha1" | "sha256"
): Promise<string> {
	const hash = createHash(algorithm);
	let offset = 0;
	for (;;) {
		const chunk = await hub.call(serverId, "fs.readChunk", {
			length: FILE_CHUNK_BYTES,
			offset,
			path,
		});
		const bytes = Buffer.from(chunk.data, "base64");
		hash.update(bytes);
		offset += bytes.byteLength;
		if (chunk.eof || bytes.byteLength === 0) {
			break;
		}
	}
	return hash.digest("hex");
}

/**
 * The version to install: the one asked for (it must belong to the project
 * and fit the server), else the newest that fits.
 */
export async function chooseVersion(
	modrinth: Pick<ModrinthClient, "version">,
	projectId: string,
	versionId: string | undefined,
	rules: {
		fits: (version: ModVersion) => boolean;
		/** Refusal when the version asked for does not fit. */
		misfit: string;
		/** The newest version that fits, if any. */
		newest: () => Promise<ModVersion | undefined>;
		/** Refusal when no version fits. */
		none: string;
	}
): Promise<ModVersion> {
	if (versionId) {
		const version = await modrinth.version(versionId);
		if (version.projectId !== projectId) {
			throw badRequest("That version belongs to a different project");
		}
		if (!rules.fits(version)) {
			throw badRequest(rules.misfit);
		}
		return version;
	}
	const newest = await rules.newest();
	if (!newest) {
		throw notFound(rules.none);
	}
	return newest;
}

/**
 * The checks every Modrinth download passes before the VM fetches it: the
 * file is hosted on cdn.modrinth.com and fits `MAX_MOD_FILE_BYTES`. The
 * agent's `fs.pull` keeps its own guards on top.
 */
export function assertModrinthDownload(file: {
	size: number;
	url: string;
}): void {
	if (!isAllowedModDownloadUrl(file.url)) {
		throw badRequest("Only files hosted on cdn.modrinth.com can be installed");
	}
	if (file.size > MAX_MOD_FILE_BYTES) {
		throw new ApiHttpError(413, "too_large", "That file is too large");
	}
}

/** The entries of a folder on the VM; a folder that does not exist is empty. */
export async function listFolder(
	hub: Hub,
	serverId: string,
	path: string
): Promise<FileEntry[]> {
	try {
		return (await hub.call(serverId, "fs.list", { path })).entries;
	} catch (error) {
		if (error instanceof RpcError && error.code === "not_found") {
			return [];
		}
		throw error;
	}
}

/** A listed file that may be identified on Modrinth. */
export interface IdentifiableFile {
	modifiedAt: number;
	modrinth: ModrinthRef | null;
	path: string;
	sizeBytes: number;
}

/** sha1 of a listed file; an unchanged file is read only once (#292). */
async function listedSha1(
	hub: Hub,
	serverId: string,
	file: IdentifiableFile
): Promise<string> {
	const key = JSON.stringify([
		serverId,
		file.path,
		file.sizeBytes,
		file.modifiedAt,
	]);
	const known = knownSha1.get(key);
	if (known) {
		return known;
	}
	const sha1 = await remoteSha1(hub, serverId, file.path);
	knownSha1.set(key, sha1, SHA1_TTL_MS);
	return sha1;
}

/**
 * Best effort: identify up to {@link IDENTIFY_MAX_FILES} unknown files of at
 * most {@link IDENTIFY_MAX_BYTES} by their sha1 on Modrinth, filling in
 * `modrinth`. `accepts` keeps only versions of the right kind (a datapack
 * zip must not be named after a mod) and files that stand for the project.
 * Failures leave the files unknown.
 */
export async function identifyBySha1(
	deps: {
		hub: Hub;
		modrinth: Pick<ModrinthClient, "project" | "versionsByHash">;
		serverId: string;
	},
	unknown: IdentifiableFile[],
	accepts: (version: ModVersion, sha1: string) => boolean
): Promise<void> {
	const candidates = unknown
		.filter((file) => file.sizeBytes <= IDENTIFY_MAX_BYTES)
		.slice(0, IDENTIFY_MAX_FILES);
	if (candidates.length === 0) {
		return;
	}
	try {
		const hashes = new Map<string, IdentifiableFile>();
		for (const file of candidates) {
			hashes.set(await listedSha1(deps.hub, deps.serverId, file), file);
		}
		const versions = await deps.modrinth.versionsByHash([...hashes.keys()]);
		for (const [sha1, version] of Object.entries(versions)) {
			const file = hashes.get(sha1);
			if (!(file && accepts(version, sha1))) {
				continue;
			}
			const project = await deps.modrinth.project(version.projectId);
			file.modrinth = {
				projectId: version.projectId,
				title: project.title,
				versionId: version.id,
				versionNumber: version.versionNumber,
			};
		}
	} catch (error) {
		log.debug("identification by sha1 skipped", {
			error: errorMessage(error),
			serverId: deps.serverId,
		});
	}
}
