import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isAdopted } from "@alchemy/db/adopted";
import { toObjectId } from "@alchemy/db/ids";
import { FastDl, type FastDlFields } from "@alchemy/db/models/fast-dl.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import {
	FASTDL_MAX_FILE_BYTES,
	FASTDL_MAX_FILES,
	FASTDL_MAX_TOTAL_BYTES,
	type FastDlDto,
	type FastDlState,
	type FastDlUnavailableReason,
	fastDlGame,
} from "@alchemy/shared/fastdl";

import { conflict } from "../../lib/errors";
import { createLogger, errorMessage } from "../../lib/logger";
import type { TunnelHub } from "../../tunnel/hub";
import { RpcError } from "../../tunnel/rpc";
import type {
	ByteRange,
	PublicFileBody,
	PublicFileDriver,
	PublicFileStore,
} from "../public-files/types";
import { type Compressor, systemBzip2 } from "./compress";
import { type RunDeps, removeFiles, syncFiles } from "./run";
import { RunEndedError, RunLease } from "./run-lease";

const log = createLogger("fastdl");

/** Public path of the files: `<API>/fastdl/<key>/maps/arena.bsp.bz2`. */
export const FASTDL_ROUTE = "/fastdl";
export const FASTDL_KEY = /^[0-9a-f]{32}$/;

/** Servers whose files are copied at the same time. */
const MAX_RUNS = 2;
/** Runs of one server in a row before the others get their turn. */
const MAX_ROUNDS = 5;
/** Files are often changed many at a time: wait until it is quiet. */
const CHANGE_DELAY_MS = 15_000;

const REFUSALS: Record<FastDlUnavailableReason, [string, string]> = {
	adopted: ["FastDL is not available for adopted servers", "adopted_server"],
	storage: ["FastDL is not set up on this platform", "fastdl_unavailable"],
	trial: ["FastDL is not available during the free trial", "trial_server"],
	unsupported_game: [
		"FastDL only works with Source games",
		"fastdl_unsupported_game",
	],
};

export interface FastDlServiceOptions {
	compress?: Compressor;
	/** Null when this platform has no public file store. */
	driver: PublicFileDriver | null;
	hub: Pick<TunnelHub, "call" | "isConnected">;
	publicApiUrl: string;
	/** Folder for files being copied; emptied after each one. */
	tempRoot: string;
}

/** A published file, ready to send. */
export interface FastDlDelivery {
	etag: string;
	open: (range?: ByteRange) => Promise<PublicFileBody | null>;
	totalBytes: number;
}

const isDuplicate = (error: unknown): boolean =>
	(error as { code?: unknown } | null)?.code === 11_000;

function plainError(error: unknown): string {
	if (error instanceof RpcError && error.code === "not_found") {
		return "The game files are not installed yet.";
	}
	return "The files could not be copied. It is tried again within ten minutes.";
}

/**
 * FastDL of Source game servers (issue #81). What should be true is on the
 * record in the database; a run makes it so. A run is started by a change
 * and by the ten-minute chore, so one that was cut off (a restart, a server
 * that went offline) is simply done again.
 */
export class FastDlService {
	private readonly again = new Set<string>();
	private readonly changed = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly options: FastDlServiceOptions;
	private readonly running = new Map<string, Promise<void>>();
	private readonly waiting = new Set<string>();

	constructor(options: FastDlServiceOptions) {
		this.options = options;
	}

	private unavailable(server: GameServerDoc): FastDlUnavailableReason | null {
		if (!fastDlGame(server.gameId)) {
			return "unsupported_game";
		}
		if (isAdopted(server)) {
			return "adopted";
		}
		if (server.trial?.active === true) {
			return "trial";
		}
		return this.options.driver ? null : "storage";
	}

	private url(key: string): string {
		return `${this.options.publicApiUrl}${FASTDL_ROUTE}/${key}/`;
	}

	private store(serverId: string): PublicFileStore | null {
		return this.options.driver?.forTenant(`fastdl/${serverId}`) ?? null;
	}

	private stateOf(serverId: string, record: FastDlFields): FastDlState {
		if (!record.enabled) {
			return "off";
		}
		if (record.leaseUntil && record.leaseUntil.getTime() > Date.now()) {
			return "syncing";
		}
		if (record.dirty && this.options.hub.isConnected(serverId)) {
			return "syncing";
		}
		if (record.lastError) {
			return "error";
		}
		return record.lastSyncAt ? "ready" : "waiting";
	}

	async view(server: GameServerDoc): Promise<FastDlDto> {
		const serverId = server._id.toString();
		const record = await FastDl.findOne({ serverId: server._id })
			.lean<FastDlFields>()
			.exec();
		const files = record?.enabled ? record.files : [];
		return {
			enabled: record?.enabled ?? false,
			fileCount: files.length,
			lastError: record?.enabled ? record.lastError : null,
			lastSyncAt: record?.lastSyncAt?.toISOString() ?? null,
			limits: {
				maxFileBytes: FASTDL_MAX_FILE_BYTES,
				maxFiles: FASTDL_MAX_FILES,
				maxTotalBytes: FASTDL_MAX_TOTAL_BYTES,
			},
			skipped: (record?.skipped ?? []).map(({ path, reason }) => ({
				path,
				reason,
			})),
			skippedCount: record?.skippedCount ?? 0,
			sourceBytes: files.reduce((sum, file) => sum + file.sourceSize, 0),
			state: record ? this.stateOf(serverId, record) : "off",
			storedBytes: files.reduce((sum, file) => sum + file.storedBytes, 0),
			unavailable: this.unavailable(server),
			url: record?.enabled ? this.url(record.key) : null,
		};
	}

	/** Turn FastDL on or off; whether that changed anything. */
	async setEnabled(server: GameServerDoc, enabled: boolean): Promise<boolean> {
		const reason = enabled ? this.unavailable(server) : null;
		if (reason) {
			const [message, code] = REFUSALS[reason];
			throw conflict(message, code);
		}
		const changed = enabled
			? await this.turnOn(server)
			: await this.turnOff(server);
		if (changed) {
			this.request(server._id.toString());
		}
		return changed;
	}

	private async turnOn({ _id }: GameServerDoc): Promise<boolean> {
		const update = () =>
			FastDl.updateOne(
				{ enabled: false, serverId: _id },
				{
					$set: {
						dirty: true,
						enabled: true,
						lastError: null,
						serverGone: false,
					},
					$setOnInsert: {
						files: [],
						key: randomBytes(16).toString("hex"),
						skipped: [],
					},
				},
				{ upsert: true }
			).exec();
		try {
			const result = await update();
			return result.upsertedCount + result.modifiedCount > 0;
		} catch (error) {
			// The record exists and is on already.
			if (isDuplicate(error)) {
				return false;
			}
			throw error;
		}
	}

	private async turnOff({ _id }: GameServerDoc): Promise<boolean> {
		const result = await FastDl.updateOne(
			{ enabled: true, serverId: _id },
			{ $set: { dirty: true, enabled: false } }
		).exec();
		return result.modifiedCount > 0;
	}

	/** Copy changed files now; 409 while FastDL is off. */
	async syncNow(server: GameServerDoc): Promise<void> {
		const result = await FastDl.updateOne(
			{ enabled: true, serverId: server._id },
			{ $set: { dirty: true } }
		).exec();
		if (result.matchedCount === 0) {
			throw conflict("Turn FastDL on first", "fastdl_off");
		}
		this.request(server._id.toString());
	}

	/** Files of the server changed in the panel: copy them once it is quiet. */
	filesChanged(serverId: string): void {
		if (!this.options.driver) {
			return;
		}
		const pending = this.changed.get(serverId);
		if (pending) {
			clearTimeout(pending);
		}
		const timer = setTimeout(() => {
			this.changed.delete(serverId);
			FastDl.updateOne(
				{ enabled: true, serverId: toObjectId(serverId) },
				{ $set: { dirty: true } }
			)
				.exec()
				.then((result) => {
					if (result.matchedCount > 0) {
						this.request(serverId);
					}
				})
				// The ten-minute chore finds the change as well.
				.catch(() => undefined);
		}, CHANGE_DELAY_MS);
		timer.unref?.();
		this.changed.set(serverId, timer);
	}

	/** The ten-minute chore: queue every server that is on or still has something to remove. */
	async tick(): Promise<number> {
		if (!this.options.driver) {
			return 0;
		}
		const records = await FastDl.find({
			$or: [
				{ enabled: true },
				{ dirty: true },
				{ serverGone: true },
				{ storeUnsure: true },
				{ "files.0": { $exists: true } },
				{ configPath: { $ne: null } },
			],
		})
			.select({ serverId: 1 })
			.lean<Pick<FastDlFields, "serverId">[]>()
			.exec();
		for (const record of records) {
			this.request(record.serverId.toString());
		}
		return records.length;
	}

	/** Start a run for a server, or one more when it has one. Never waits. */
	request(serverId: string): void {
		if (this.running.has(serverId)) {
			this.again.add(serverId);
			return;
		}
		this.waiting.add(serverId);
		this.next();
	}

	/** Resolves when nothing runs or waits any more. */
	async idle(): Promise<void> {
		while (this.running.size > 0) {
			await Promise.all(this.running.values());
		}
	}

	private next(): void {
		for (const serverId of this.waiting) {
			if (this.running.size >= MAX_RUNS) {
				return;
			}
			this.waiting.delete(serverId);
			const run = this.rounds(serverId)
				.catch((error: unknown) => {
					log.error("FastDL run failed", {
						error: errorMessage(error),
						serverId,
					});
				})
				.then(() => {
					this.running.delete(serverId);
					if (this.again.delete(serverId)) {
						this.waiting.add(serverId);
					}
					this.next();
				});
			this.running.set(serverId, run);
		}
	}

	private async rounds(serverId: string): Promise<void> {
		for (let round = 0; round < MAX_ROUNDS; round += 1) {
			const store = this.store(serverId);
			const lease = store ? await RunLease.take(toObjectId(serverId)) : null;
			if (!(store && lease)) {
				return;
			}
			let more = false;
			try {
				await this.round({
					compress: this.options.compress ?? systemBzip2,
					folder: join(this.options.tempRoot, serverId),
					hub: this.options.hub,
					lease,
					serverId,
					store,
				});
			} catch (error) {
				await this.failed(lease, serverId, error);
			} finally {
				more = await lease.release();
			}
			if (!more) {
				return;
			}
		}
		// Changed again and again: the other servers first.
		this.again.add(serverId);
	}

	private async round(deps: RunDeps): Promise<void> {
		const { lease, serverId } = deps;
		// Left by a run that was cut off.
		await rm(deps.folder, { force: true, recursive: true });
		const server = await GameServer.findById(lease.record.serverId).exec();
		const gone =
			!server || server.status === "deleting" || server.status === "deleted";
		const game = server ? fastDlGame(server.gameId) : null;
		if (gone || !game) {
			await lease.write({ $set: { enabled: false } });
		}
		if (gone || !game || !lease.record.enabled) {
			await removeFiles(deps, { serverGone: gone });
			return;
		}
		if (this.options.hub.isConnected(serverId)) {
			await syncFiles(deps, {
				game,
				gameId: server.gameId,
				url: this.url(lease.record.key),
			});
		}
	}

	/** Keep what went wrong for the owner; the chore tries again. */
	private async failed(
		lease: RunLease,
		serverId: string,
		error: unknown
	): Promise<void> {
		if (
			error instanceof RunEndedError ||
			(error instanceof RpcError && error.code === "agent_offline")
		) {
			return;
		}
		log.warn("FastDL files not copied", {
			error: errorMessage(error),
			serverId,
		});
		await lease
			.write({ $set: { lastError: plainError(error) } })
			.catch(() => undefined);
	}

	/** A published file by its public address; null for anything else. */
	async delivery(key: string, path: string): Promise<FastDlDelivery | null> {
		const record = await FastDl.findOne(
			{ enabled: true, "files.storedAs": path, key },
			{ files: { $elemMatch: { storedAs: path } }, serverId: 1 }
		)
			.lean<Pick<FastDlFields, "files" | "serverId">>()
			.exec();
		const file = record?.files[0];
		const store = record ? this.store(record.serverId.toString()) : null;
		if (!(file && store)) {
			return null;
		}
		return {
			etag: `"${file.storedBytes.toString(16)}-${Math.trunc(file.modifiedAt).toString(16)}"`,
			open: (range) => store.get(file.storedAs, range),
			totalBytes: file.storedBytes,
		};
	}
}

/** The server is being deleted: its address stops now, a run removes the files. */
export async function endFastDl(serverId: string): Promise<void> {
	await FastDl.updateOne(
		{ serverId: toObjectId(serverId) },
		{ $set: { dirty: true, enabled: false, serverGone: true } }
	).exec();
}
