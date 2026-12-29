import type { FastDlFile } from "@alchemy/db/models/fast-dl.model";
import {
	FASTDL_MAX_SKIPPED_LISTED,
	type FastDlGame,
} from "@alchemy/shared/fastdl";

import type { TunnelHub } from "../../tunnel/hub";
import type { PublicFileStore } from "../public-files/types";
import type { Compressor } from "./compress";
import { copyFile } from "./copy-file";
import type { RunLease } from "./run-lease";
import { type FastDlSource, scanFastDl } from "./scan";
import { clearDownloadUrl, setDownloadUrl } from "./server-config";

export interface RunDeps {
	compress: Compressor;
	/** Folder for the file being copied; only this run uses it. */
	folder: string;
	hub: Pick<TunnelHub, "call" | "isConnected">;
	lease: RunLease;
	serverId: string;
	store: PublicFileStore;
}

const isCurrent = (
	file: FastDlFile | undefined,
	source: FastDlSource
): boolean =>
	file !== undefined &&
	file.modifiedAt === source.modifiedAt &&
	file.source === source.path &&
	file.sourceSize === source.size;

/** Remove what the record does not name: left by a run that was cut off. */
async function removeStrays(
	{ lease, store }: RunDeps,
	files: Map<string, FastDlFile>
): Promise<void> {
	const known = new Set([...files.values()].map((file) => file.storedAs));
	for (const entry of await store.list()) {
		if (!known.has(entry.path)) {
			await store.delete(entry.path);
		}
	}
	await lease.write({ $set: { storeUnsure: false } });
}

/**
 * Bring the public copies in line with the server's download folders. Every
 * step is on record before the next one starts, so a restart in the middle
 * goes on where it stopped. The game is pointed at the files last, when
 * they are all there.
 */
export async function syncFiles(
	deps: RunDeps,
	options: { game: FastDlGame; gameId: string; url: string }
): Promise<void> {
	const { hub, lease, serverId } = deps;
	const { game, gameId, url } = options;
	const scan = await scanFastDl(
		async (path) => (await hub.call(serverId, "fs.list", { path })).entries,
		gameId,
		game
	);
	await lease.assertOn();
	const files = new Map(lease.record.files.map((file) => [file.name, file]));
	const { skipped } = scan;
	let unsure = lease.record.storeUnsure;
	const beforeChange = async () => {
		await lease.assertOn();
		if (!unsure) {
			await lease.write({ $set: { storeUnsure: true } });
			unsure = true;
		}
	};
	const unpublish = async (name: string) => {
		await beforeChange();
		await lease.write({ $pull: { files: { name } } });
		files.delete(name);
	};

	const wanted = new Set(scan.files.map((file) => file.name));
	for (const name of [...files.keys()]) {
		if (!wanted.has(name)) {
			await unpublish(name);
		}
	}
	for (const source of scan.files) {
		if (isCurrent(files.get(source.name), source)) {
			continue;
		}
		await beforeChange();
		const result = await copyFile(
			{
				compress: deps.compress,
				folder: deps.folder,
				hub,
				serverId,
				store: deps.store,
			},
			source
		);
		if ("file" in result) {
			await lease.saveFile(result.file);
			files.set(source.name, result.file);
			continue;
		}
		skipped.push({ path: source.path, reason: result.skipped });
		if (files.has(source.name)) {
			await unpublish(source.name);
		}
	}
	if (unsure) {
		await removeStrays(deps, files);
	}

	await lease.assertOn();
	const configPath = `${game.folder}/cfg/server.cfg`;
	await lease.write({ $set: { configPath } });
	await setDownloadUrl(hub, serverId, configPath, url);
	await lease.write({
		$set: {
			lastError: null,
			lastSyncAt: new Date(),
			skipped: skipped.slice(0, FASTDL_MAX_SKIPPED_LISTED),
			skippedCount: skipped.length,
		},
	});
}

/** Remove every public copy, then the address from the server's config. */
export async function removeFiles(
	deps: RunDeps,
	options: { serverGone: boolean }
): Promise<void> {
	const { hub, lease, serverId, store } = deps;
	const { configPath, files, storeUnsure } = lease.record;
	if (files.length > 0 || storeUnsure) {
		await store.deleteAll();
	}
	await lease.write({
		$set: {
			files: [],
			lastError: null,
			lastSyncAt: null,
			serverGone: options.serverGone,
			skipped: [],
			skippedCount: 0,
			storeUnsure: false,
		},
	});
	if (options.serverGone) {
		await lease.remove();
		return;
	}
	// A server that is offline keeps the lines until it is back; the address answers 404.
	if (configPath && hub.isConnected(serverId)) {
		await clearDownloadUrl(hub, serverId, configPath);
		await lease.write({ $set: { configPath: null } });
	}
}
