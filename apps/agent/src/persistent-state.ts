import {
	chmodSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { VOLUME_MOUNT_PATH } from "./volume";

/**
 * Root-only directory on the Volume holding the agent state files that must
 * survive hibernation and VM replacement (v4 F9). The rest of the state dir
 * (`state.json`, `game.pid`) stays per VM on purpose: a fresh VM must take
 * its runtime config from the control plane's `welcome`, never from a
 * stale copy.
 */
export const PERSISTENT_STATE_DIR = `${VOLUME_MOUNT_PATH}/.alchemy-agent`;
/**
 * State files mirrored to {@link PERSISTENT_STATE_DIR}: the SFTP host key
 * (`SFTP_HOST_KEY_FILE` in `@alchemy/shared/sftp`; not imported so the
 * launcher bundle stays free of the shared contract and zod).
 */
export const PERSISTENT_STATE_FILES = ["sftp_host_ed25519"] as const;

export interface PersistentStateOptions {
	/** Default: the mount point is on another device than its parent. */
	readonly isMounted?: (path: string) => boolean;
	/** Where the Volume is mounted (default {@link VOLUME_MOUNT_PATH}). */
	readonly mountPath?: string;
	/** Default {@link PERSISTENT_STATE_DIR}. */
	readonly persistDir?: string;
	/** The agent's `AGENT_STATE_DIR`. */
	readonly stateDir: string;
}

export interface PersistentStateResult {
	/** Files copied from the Volume into the state dir. */
	readonly installed: string[];
	/** Files copied from the state dir to the Volume. */
	readonly saved: string[];
	/** Why nothing was done, if so. */
	readonly skipped?: "not_mounted" | "state_on_volume";
}

/** A mount point is a directory on another device than its parent. */
export const isMountPoint = (path: string): boolean => {
	const self = statSync(path, { throwIfNoEntry: false });
	const parent = statSync(dirname(path), { throwIfNoEntry: false });
	return Boolean(self?.isDirectory() && parent && self.dev !== parent.dev);
};

/** Contents of a regular file (never through a symlink), or undefined. */
const readRegularFile = (path: string): Buffer | undefined => {
	const stat = lstatSync(path, { throwIfNoEntry: false });
	return stat?.isFile() ? readFileSync(path) : undefined;
};

/** Write a 0600 file atomically (temp file + rename in the same directory). */
const writePrivateFile = (path: string, content: Buffer): void => {
	const temp = `${path}.tmp-${process.pid}`;
	writeFileSync(temp, content, { mode: 0o600 });
	chmodSync(temp, 0o600);
	renameSync(temp, path);
};

const isInside = (child: string, parent: string): boolean => {
	const rel = relative(parent, child);
	return rel === "" || !(rel.startsWith("..") || rel.startsWith("/"));
};

/**
 * Mirror {@link PERSISTENT_STATE_FILES} between the agent state dir and the
 * Volume. The Volume copy is the identity: when it exists it is installed
 * into the state dir (replacing a differing local file); a local file is
 * saved to the Volume only while the Volume has none. Symlinks are never
 * followed. Does nothing until the Volume is mounted (writing below the
 * mount point would land on the root disk and be hidden later).
 */
export const syncPersistentState = (
	options: PersistentStateOptions
): PersistentStateResult => {
	const mountPath = options.mountPath ?? VOLUME_MOUNT_PATH;
	const persistDir = options.persistDir ?? PERSISTENT_STATE_DIR;
	if (isInside(options.stateDir, mountPath)) {
		return { installed: [], saved: [], skipped: "state_on_volume" };
	}
	if (!(options.isMounted ?? isMountPoint)(mountPath)) {
		return { installed: [], saved: [], skipped: "not_mounted" };
	}
	mkdirSync(persistDir, { mode: 0o700, recursive: true });
	chmodSync(persistDir, 0o700);
	mkdirSync(options.stateDir, { mode: 0o700, recursive: true });
	const installed: string[] = [];
	const saved: string[] = [];
	for (const file of PERSISTENT_STATE_FILES) {
		const persistedPath = join(persistDir, file);
		const localPath = join(options.stateDir, file);
		const persisted = readRegularFile(persistedPath);
		const local = readRegularFile(localPath);
		if (persisted) {
			if (!local?.equals(persisted)) {
				writePrivateFile(localPath, persisted);
				installed.push(file);
			}
		} else if (local && !lstatSync(persistedPath, { throwIfNoEntry: false })) {
			writePrivateFile(persistedPath, local);
			saved.push(file);
		}
	}
	return { installed, saved };
};
