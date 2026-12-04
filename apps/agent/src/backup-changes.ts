import { readFile, rename, writeFile } from "node:fs/promises";
import {
	BACKUP_FINGERPRINT_TIMEOUT_MS,
	type BackupChangeReason,
	type BackupChangesResult,
} from "@alchemy/shared/backup-changes";
import type { Backup, RpcMethod } from "@alchemy/shared/protocol";
import { z } from "zod";
import { BACKUP_FIND_ARGS } from "./backup-archive-rules";
import { createLogger } from "./log";
import { spawnIdentity } from "./owned";
import type { Owner } from "./owner";
import type { RpcHandlers } from "./rpc";
import { SHUTDOWN_ALLOWED_METHODS } from "./shutdown";

const log = createLogger("backup-changes");

/**
 * Parity gap 5, "only if something changed" backup steps. The signal is
 * described in `@alchemy/shared/backup-changes`; this module computes the
 * data folder fingerprint, remembers it per schedule when a scheduled backup
 * starts, tracks changes made through the agent, and answers
 * `backup.changes`.
 */

/**
 * `find` arguments for the fingerprint: the backup's own selection
 * ({@link BACKUP_FIND_ARGS}, which ends with `-print0`) printing type, size,
 * modified time, change time and path of every entry instead. The change
 * time catches writes that put an old modified time back (an archive
 * extracted with its times, `touch -r`). Symlinks are not followed, so their
 * own size and times count.
 */
export const FINGERPRINT_FIND_ARGS: readonly string[] = [
	...BACKUP_FIND_ARGS.slice(0, -1),
	"-printf",
	"%y %s %T@ %C@ %P\\0",
];

/** A fingerprint computed within this window is reused (check, then create). */
export const FINGERPRINT_REUSE_MS = 30_000;
/** Schedules remembered in the state file (a server has at most 20). */
export const MAX_REMEMBERED_SCHEDULES = 50;

/** `find` complaining about the data root itself. */
const FIND_ROOT_FAILED = /^find: '\.'/m;

/**
 * RPCs that never count as a change made through the agent: reads, backup
 * bookkeeping (the scheduled backup itself and its rotation) and power
 * actions (a start or stop already breaks the "game ran without a break"
 * rule). Console commands are judged one by one, see
 * {@link commandCountsAsChange}.
 */
const NOT_A_CHANGE: ReadonlySet<RpcMethod> = new Set<RpcMethod>([
	...SHUTDOWN_ALLOWED_METHODS,
	"backup.changes",
	"backup.create",
	"backup.delete",
	"backup.fetch",
	"backup.list",
	"backup.upload",
	"power.kill",
	"power.restart",
	"power.start",
	"power.stop",
	"world.list",
]);

/**
 * Console commands that only talk, list or save what the game already
 * holds. A schedule's own "say" or "save-all" before its backup must not
 * block every skip; any other command (give, fill, op, a plugin command)
 * may change the world, so it counts as a change.
 */
const HARMLESS_COMMANDS: ReadonlySet<string> = new Set([
	"list",
	"save",
	"save-all",
	"save-off",
	"save-on",
	"say",
]);

const LEADING_SLASH = /^\//;
const WHITESPACE = /\s+/;

/** Whether a console command counts as a change made through the agent. */
export function commandCountsAsChange(command: string): boolean {
	const word =
		command.trim().replace(LEADING_SLASH, "").split(WHITESPACE, 1)[0] ?? "";
	return !HARMLESS_COMMANDS.has(word.toLowerCase());
}

/** Whether a call of `method` counts as a file change made through the agent. */
export function countsAsChange(method: RpcMethod, params?: unknown): boolean {
	if (method === "console.command") {
		const command = (params as { command?: unknown } | undefined)?.command;
		return typeof command !== "string" || commandCountsAsChange(command);
	}
	return !NOT_A_CHANGE.has(method);
}

const RecordSchema = z.object({
	backupId: z.string(),
	fingerprint: z.string(),
	/** When the fingerprint was taken (agent clock, epoch ms). */
	takenAt: z.number(),
});
export type FingerprintRecord = z.infer<typeof RecordSchema>;

const StateSchema = z.object({
	schedules: z.record(z.string(), RecordSchema),
});

export interface ChangeFacts {
	/** The recorded backup as listed now (null: deleted). */
	backup: Pick<Backup, "status"> | null;
	/** Fingerprint now; null when the walk failed. */
	current: string | null;
	/** When the game process started; null while it is not running. */
	gameStartedAt: number | null;
	/** Start of the current run of "running, nobody online" polls; null otherwise. */
	idleSince: number | null;
	/** Last change made through the agent (panel, SFTP); null when none since start. */
	lastChangeAt: number | null;
	record: FingerprintRecord | null;
}

function result(changed: boolean, reason: BackupChangeReason) {
	return { changed, reason };
}

/**
 * The decision, in order: no comparable backup or a failed walk count as
 * changed; an equal fingerprint is unchanged; a change made through the agent
 * is changed; a game that ran without a break and with nobody online since
 * the fingerprint was taken only saved its own files.
 */
export function decideBackupChange(facts: ChangeFacts): {
	changed: boolean;
	reason: BackupChangeReason;
} {
	const { record } = facts;
	if (!record || facts.backup?.status !== "ready") {
		return result(true, "no_previous_backup");
	}
	if (facts.current === null) {
		return result(true, "check_failed");
	}
	if (facts.current === record.fingerprint) {
		return result(false, "no_file_changed");
	}
	if (facts.lastChangeAt !== null && facts.lastChangeAt >= record.takenAt) {
		return result(true, "owner_changes");
	}
	if (
		facts.gameStartedAt !== null &&
		facts.gameStartedAt <= record.takenAt &&
		facts.idleSince !== null &&
		facts.idleSince <= record.takenAt
	) {
		return result(false, "only_game_saves");
	}
	return result(true, "files_changed");
}

/**
 * sha256 over `find` output for `dataDir`, run as the file owner (like the
 * backup itself). Null when find fails on the root, exits above 1, or runs
 * past `timeoutMs`. Exit 1 (unreadable or vanished entries) is accepted and
 * its messages are hashed too, so a change in what is unreadable counts.
 */
export async function fingerprintDataDir(
	dataDir: string,
	owner: Owner | null,
	timeoutMs = BACKUP_FINGERPRINT_TIMEOUT_MS
): Promise<string | null> {
	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const find = Bun.spawn(["find", ...FINGERPRINT_FIND_ARGS], {
			...spawnIdentity(owner),
			cwd: dataDir,
			stderr: "pipe",
			stdin: "ignore",
			stdout: "pipe",
		});
		timer = setTimeout(() => {
			timedOut = true;
			find.kill("SIGKILL");
		}, timeoutMs);
		const hasher = new Bun.CryptoHasher("sha256");
		const pump = (async () => {
			for await (const chunk of find.stdout) {
				hasher.update(chunk);
			}
		})();
		const [stderr, code] = await Promise.all([
			new Response(find.stderr).text(),
			find.exited,
			pump,
		]);
		if (timedOut || code > 1 || (code === 1 && FIND_ROOT_FAILED.test(stderr))) {
			return null;
		}
		if (code === 1) {
			hasher.update(`\0${stderr}`);
		}
		return hasher.digest("hex");
	} catch (error) {
		log.warn("fingerprint walk failed", error);
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export interface BackupChangeTrackerOptions {
	dataDir: string;
	/** Override of the walk (tests). */
	fingerprint?: () => Promise<string | null>;
	game: { readonly isRunning: boolean; readonly uptimeSeconds: number };
	/** Start of the current idle run (StatsCollector.idleStartedAt). */
	idleSince: () => number | null;
	listBackups: () => Promise<{ backups: Backup[] }>;
	now?: () => number;
	owner: () => Owner | null;
	/** JSON file on the Volume, so a wake or agent update keeps it. */
	stateFile: string;
}

/** Remembers fingerprints per schedule and answers `backup.changes`. */
export class BackupChangeTracker {
	private readonly options: BackupChangeTrackerOptions;
	private lastChangeAt: number | null = null;
	private recent: { fingerprint: string; takenAt: number } | null = null;
	private writes: Promise<void> = Promise.resolve();

	constructor(options: BackupChangeTrackerOptions) {
		this.options = options;
	}

	private now(): number {
		return this.options.now?.() ?? Date.now();
	}

	/** A change made through the agent outside the RPCs (an SFTP session). */
	noteChange(): void {
		this.lastChangeAt = this.now();
	}

	/**
	 * Walk the data folder. `reuse` (a backup right after a check) takes a
	 * fingerprint from the last {@link FINGERPRINT_REUSE_MS}: its older
	 * `takenAt` only makes the next check stricter. A check always walks.
	 */
	private async fingerprint(reuse: boolean): Promise<{
		fingerprint: string;
		takenAt: number;
	} | null> {
		const takenAt = this.now();
		if (
			reuse &&
			this.recent &&
			takenAt - this.recent.takenAt < FINGERPRINT_REUSE_MS
		) {
			return this.recent;
		}
		const fingerprint = await (this.options.fingerprint
			? this.options.fingerprint()
			: fingerprintDataDir(this.options.dataDir, this.options.owner()));
		if (fingerprint === null) {
			return null;
		}
		this.recent = { fingerprint, takenAt };
		return this.recent;
	}

	private async load(): Promise<Record<string, FingerprintRecord>> {
		try {
			const parsed = StateSchema.safeParse(
				JSON.parse(await readFile(this.options.stateFile, "utf8"))
			);
			return parsed.success ? parsed.data.schedules : {};
		} catch {
			return {};
		}
	}

	private remember(scheduleId: string, record: FingerprintRecord) {
		const write = this.writes.then(async () => {
			const schedules = { ...(await this.load()), [scheduleId]: record };
			const kept = Object.entries(schedules)
				.sort(([, a], [, b]) => b.takenAt - a.takenAt)
				.slice(0, MAX_REMEMBERED_SCHEDULES);
			const temp = `${this.options.stateFile}.tmp`;
			await writeFile(
				temp,
				JSON.stringify({ schedules: Object.fromEntries(kept) }),
				{ mode: 0o600 }
			);
			await rename(temp, this.options.stateFile);
		});
		this.writes = write.catch((error) =>
			log.warn("could not save the backup fingerprint", error)
		);
		return this.writes;
	}

	/** `backup.changes`: compare with the newest backup `scheduleId` started. */
	async changes(scheduleId: string): Promise<BackupChangesResult> {
		await this.writes;
		const record = (await this.load())[scheduleId] ?? null;
		const backup = record
			? ((await this.options.listBackups()).backups.find(
					(entry) => entry.id === record.backupId
				) ?? null)
			: null;
		const comparable = record !== null && backup?.status === "ready";
		const current = comparable ? await this.fingerprint(false) : null;
		const { game } = this.options;
		return decideBackupChange({
			backup,
			current: current?.fingerprint ?? null,
			gameStartedAt: game.isRunning
				? this.now() - game.uptimeSeconds * 1000
				: null,
			idleSince: this.options.idleSince(),
			lastChangeAt: this.lastChangeAt,
			record,
		});
	}

	/**
	 * Wrap the RPC handlers: changing calls (and console commands outside
	 * the harmless list) set the last-change time when they start and when
	 * they end, and a scheduled `backup.create` records
	 * the fingerprint taken just before it.
	 */
	track(handlers: RpcHandlers): RpcHandlers {
		const tracked: Record<string, (params: unknown) => Promise<unknown>> = {};
		for (const [method, handler] of Object.entries(handlers) as [
			RpcMethod,
			((params: unknown) => Promise<unknown>) | undefined,
		][]) {
			if (!handler) {
				continue;
			}
			if (method === "backup.create") {
				tracked[method] = (params) => this.create(params, handler);
			} else if (NOT_A_CHANGE.has(method)) {
				tracked[method] = handler;
			} else {
				tracked[method] = async (params) => {
					const changes = countsAsChange(method, params);
					if (changes) {
						this.noteChange();
					}
					try {
						return await handler(params);
					} finally {
						if (changes) {
							this.noteChange();
						}
					}
				};
			}
		}
		return tracked as unknown as RpcHandlers;
	}

	private async create(
		params: unknown,
		handler: (params: unknown) => Promise<unknown>
	): Promise<unknown> {
		const { scheduleId } = params as { scheduleId?: string };
		if (!scheduleId) {
			return handler(params);
		}
		const taken = await this.fingerprint(true).catch(() => null);
		const backup = (await handler(params)) as Backup;
		if (taken) {
			await this.remember(scheduleId, {
				backupId: backup.id,
				fingerprint: taken.fingerprint,
				takenAt: taken.takenAt,
			});
		}
		return backup;
	}
}
