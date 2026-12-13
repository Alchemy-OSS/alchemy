import { chown, lchown, lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
	DEFAULT_STOP_TIMEOUT_SECONDS,
	type ExtraMount,
	isSafeMountSource,
	isSafeMountTarget,
	MAX_EXTRA_MOUNTS,
	MAX_STOP_TIMEOUT_SECONDS,
} from "@alchemy/shared/games";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { AgentError, isErrno } from "../errors";
import { parseOwner } from "../owner";

const TRAILING_SLASHES = /\/+$/;

/**
 * Seconds the game gets to save and exit after SIGTERM (feature
 * "stop-timeout"): the config's `stopTimeoutSeconds`, else 10. A value
 * outside 1..150 (a config that did not go through the schema) falls back
 * to the default or the upper bound, so a stop always ends.
 */
export function stopTimeoutSecondsOf(
	config: Pick<GameRuntimeConfig, "stopTimeoutSeconds"> | null | undefined
): number {
	const value = config?.stopTimeoutSeconds;
	if (value === undefined || !Number.isInteger(value) || value < 1) {
		return DEFAULT_STOP_TIMEOUT_SECONDS;
	}
	return Math.min(value, MAX_STOP_TIMEOUT_SECONDS);
}

const isInside = (child: string, parent: string): boolean =>
	child === parent || child.startsWith(`${parent}/`);

/**
 * The extra mounts of a config (feature "extra-mounts"), checked again on
 * the agent: the control plane validated them, but a bad entry here would
 * mount a path outside the game data directory into the container, so the
 * agent never trusts them. Throws `invalid_params` for the whole config when
 * one entry is bad; nothing is mounted then.
 */
export function checkedExtraMounts(
	config: Pick<GameRuntimeConfig, "dataMountPath" | "extraMounts">
): ExtraMount[] {
	const mounts = config.extraMounts ?? [];
	if (mounts.length > MAX_EXTRA_MOUNTS) {
		throw new AgentError(
			"invalid_params",
			`Refusing the configuration: more than ${MAX_EXTRA_MOUNTS} extra mounts`
		);
	}
	const dataMount = config.dataMountPath.replace(TRAILING_SLASHES, "");
	const sources = new Set<string>();
	const targets = new Set<string>();
	for (const mount of mounts) {
		if (
			typeof mount?.source !== "string" ||
			typeof mount.target !== "string" ||
			!isSafeMountSource(mount.source) ||
			!isSafeMountTarget(mount.target)
		) {
			throw new AgentError(
				"invalid_params",
				"Refusing the configuration: an extra mount has an unsafe source or target path"
			);
		}
		// A mount on the data mount or above it would hide the game data.
		if (isInside(dataMount, mount.target)) {
			throw new AgentError(
				"invalid_params",
				"Refusing the configuration: an extra mount would hide the game data directory"
			);
		}
		if (sources.has(mount.source) || targets.has(mount.target)) {
			throw new AgentError(
				"invalid_params",
				"Refusing the configuration: an extra mount is listed twice"
			);
		}
		sources.add(mount.source);
		targets.add(mount.target);
	}
	return mounts.map((mount) => ({
		source: mount.source,
		target: mount.target,
	}));
}

/** `--volume` values of the extra mounts, `<dataDir>/<source>:<target>`. */
export function extraMountVolumes(
	config: Pick<GameRuntimeConfig, "dataMountPath" | "extraMounts">,
	dataDir: string
): string[] {
	const root = dataDir.replace(TRAILING_SLASHES, "");
	return checkedExtraMounts(config).map(
		(mount) => `${root}/${mount.source}:${mount.target}`
	);
}

/**
 * Create `dataDir` and hand it to the game's file owner before the
 * container starts. The node boot script creates it root-owned with mode
 * 700, so a game that runs as its own user (TF2's srcds as 1000:1000)
 * could not write its files and crash-looped with "Permission denied".
 * Only the folder itself changes owner: its contents keep theirs. The
 * parent stays root-owned, so this chown cannot be raced; a link in its
 * place is refused.
 */
export async function prepareDataRoot(
	config: Pick<GameRuntimeConfig, "fileOwner">,
	dataDir: string
): Promise<void> {
	await mkdir(dataDir, { recursive: true });
	const stats = await lstat(dataDir);
	if (stats.isSymbolicLink()) {
		throw new AgentError(
			"invalid_path",
			"Refusing to start: the server files folder is a link."
		);
	}
	const owner = parseOwner(config.fileOwner);
	if (owner && (stats.uid !== owner.uid || stats.gid !== owner.gid)) {
		await lchown(dataDir, owner.uid, owner.gid);
	}
}

/**
 * Create the source directory of every extra mount below `dataDir`, one
 * path segment at a time: an existing segment must be a real directory (a
 * symlink could point the bind mount at any host path, so it is refused),
 * a missing one is created and given the game's file owner. Docker would
 * otherwise create a missing source owned by root, which the game could not
 * write to.
 */
export async function prepareExtraMounts(
	config: Pick<
		GameRuntimeConfig,
		"dataMountPath" | "extraMounts" | "fileOwner"
	>,
	dataDir: string
): Promise<void> {
	const mounts = checkedExtraMounts(config);
	if (mounts.length === 0) {
		return;
	}
	const owner = parseOwner(config.fileOwner);
	for (const mount of mounts) {
		let current = dataDir;
		for (const segment of mount.source.split("/")) {
			current = join(current, segment);
			await ensureRealDirectory(current, mount.source, owner);
		}
	}
}

async function ensureRealDirectory(
	path: string,
	source: string,
	owner: { gid: number; uid: number } | null
): Promise<void> {
	let stats: Awaited<ReturnType<typeof lstat>> | null = null;
	try {
		stats = await lstat(path);
	} catch (error) {
		if (!isErrno(error, "ENOENT")) {
			throw error;
		}
	}
	if (stats === null) {
		await mkdir(path);
		if (owner) {
			await chown(path, owner.uid, owner.gid);
		}
		return;
	}
	if (stats.isSymbolicLink()) {
		throw new AgentError(
			"invalid_path",
			`Refusing to start: "${source}" in the server files is or passes through a link. Delete the link and start again.`
		);
	}
	if (!stats.isDirectory()) {
		throw new AgentError(
			"invalid_path",
			`Refusing to start: "${source}" in the server files must be a folder, but a file is in the way.`
		);
	}
}
