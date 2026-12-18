import { isAdopted } from "@alchemy/db/adopted";
import { isObjectIdString, toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	ProvisionJob,
	type ProvisionJobContext,
	type ProvisionJobDoc,
	type ProvisionJobFields,
} from "@alchemy/db/models/provision-job.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import { JOB_PRIORITY } from "@alchemy/shared/fleet";
import type { Types } from "mongoose";

import { ADOPTED_JOB_REASON, adoptedRefusal } from "../lib/adopted";
import { waitWithLease } from "../lib/server-action-lock";
import type { StartsSwitch } from "../lib/starts-paused";
import { CLAIM_SCAN_LIMIT, scanClaimable } from "./claim-scan";
import { heldWhileStartsPaused, startsGame } from "./lifecycle";
import { HOST_STALE_MS, recoverStaleJobs } from "./stale-jobs";

/** Whether `serverId` is an adopted server (no job may run on it). */
async function adoptedServer(serverId: string): Promise<boolean> {
	if (!isObjectIdString(serverId)) {
		return false;
	}
	const server = await GameServer.findById(serverId)
		.select({ adopted: 1 })
		.lean<{ adopted?: unknown }>()
		.exec();
	return isAdopted(server);
}

/** A job loaded without its log (`list`). */
export type ProvisionJobLean = Omit<ProvisionJobFields, "log"> & {
	_id: Types.ObjectId;
};

export const DEFAULT_MAX_ATTEMPTS = 3;
/** #64: lease of the per-server enqueue lock (a find and an insert). */
export const ENQUEUE_LEASE_MS = 10_000;

export interface EnqueueOptions {
	/** Why the job exists (e.g. `{ reason: "plan_change", from, to }`). */
	context?: ProvisionJobContext;
	maxAttempts?: number;
	/** v4 F4: default `JOB_PRIORITY.interactive`, background for hibernate / network jobs. */
	priority?: number;
	/** v4 F4: the fleet rollout queuing the job. */
	rolloutId?: Types.ObjectId | null;
	runAfter?: Date;
	/** v4: "network" = DNS / firewall / ports only (a `redeploy`). */
	scope?: "network" | null;
}

/** Default priority of a job (v4 F4). */
export function defaultJobPriority(
	action: ProvisionAction,
	scope: "network" | null
): number {
	return action === "hibernate" || scope === "network"
		? JOB_PRIORITY.background
		: JOB_PRIORITY.interactive;
}

/** `list()`'s query (uses the {serverId, createdAt} index). */
export function jobListQuery(serverId: string, limit: number) {
	return ProvisionJob.find({ serverId: toObjectId(serverId) })
		.sort({ createdAt: -1 })
		.limit(limit)
		.select({ log: 0 });
}

/** v5 H3: `context.reason` of a hibernate queued by idle auto-hibernate. */
export const IDLE_HIBERNATE_REASON = "idle_hibernate";

export interface JobQueueOptions extends StartsSwitch {
	/**
	 * Starts paused: whether a network redeploy of this server could bring
	 * its VM up now (wired to `networkRedeployMayStart` on the stored
	 * server). Such a job is dropped when claimed ({@link JobQueue.holdBack}).
	 */
	networkJobMayStart?: (serverId: string) => Promise<boolean>;
	/**
	 * Starts paused: a start job was queued for this server and is held
	 * (wired to set the server's status message to the pause text).
	 */
	onStartHeld?: (serverId: string) => Promise<unknown>;
	/**
	 * Starts paused: whether this server's jobs are never held (wired to
	 * the stored server being complimentary, `startsSwitchFor`).
	 */
	pauseExempt?: (serverId: string) => Promise<boolean>;
	/** Queued jobs one scan of `claimNext()` reads (tests lower it). */
	scanLimit?: number;
	/**
	 * Why a start job of this server must not run, or null (wired to the
	 * billing state of the stored server). The job is canceled when claimed.
	 */
	startRefusal?: (serverId: string) => Promise<string | null>;
}

/** `error` of a network redeploy dropped while starts are paused. */
export const NETWORK_JOB_DROPPED_REASON =
	"Starts are paused and this network change could start the server; it applies with the next deploy or wake";

/** Mongo-backed provision job queue. Jobs for one server are strictly serialized. */
export class JobQueue implements StartsSwitch {
	/**
	 * Starts paused (`SERVER_STARTS_PAUSED`): start jobs stay queued and are
	 * claimed again once the switch is off. Other jobs run as always.
	 */
	readonly startsPaused: boolean;
	private readonly networkJobMayStart: JobQueueOptions["networkJobMayStart"];
	private readonly onStartHeld: JobQueueOptions["onStartHeld"];
	private readonly pauseExempt: JobQueueOptions["pauseExempt"];
	private readonly queuedListeners = new Set<() => void>();
	private readonly scanLimit: number;
	private readonly startRefusal: JobQueueOptions["startRefusal"];

	constructor(options: JobQueueOptions = {}) {
		this.startsPaused = options.startsPaused ?? false;
		this.networkJobMayStart = options.networkJobMayStart;
		this.onStartHeld = options.onStartHeld;
		this.pauseExempt = options.pauseExempt;
		this.scanLimit = options.scanLimit ?? CLAIM_SCAN_LIMIT;
		this.startRefusal = options.startRefusal;
	}

	/**
	 * Call `listener` each time this queue stores a job that may run now
	 * (the worker of this process claims it at once instead of at its next
	 * poll; other instances still find it by polling). Returns the unsubscribe.
	 */
	onQueued(listener: () => void): () => void {
		this.queuedListeners.add(listener);
		return () => {
			this.queuedListeners.delete(listener);
		};
	}

	/**
	 * Same as `onQueued` (name used by the perf-boot enqueue kick): one
	 * listener set, so a queued job wakes the worker once.
	 */
	onEnqueue(listener: () => void): () => void {
		return this.onQueued(listener);
	}

	private notifyQueued(job: Pick<ProvisionJobFields, "runAfter">): void {
		if (job.runAfter.getTime() > Date.now()) {
			return;
		}
		for (const listener of this.queuedListeners) {
			try {
				listener();
			} catch {
				// A listener never fails the enqueue; the poll still finds the job.
			}
		}
	}
	/**
	 * Queue a job. Idempotent: when a queued job with the same action already
	 * exists for the server it is returned instead of creating a duplicate.
	 * Throws 409 `adopted_server` for an adopted server: no job ever runs on
	 * a machine Alchemy did not create.
	 */
	async enqueue(
		serverId: string,
		action: ProvisionAction,
		options: EnqueueOptions = {}
	): Promise<ProvisionJobDoc> {
		if (await adoptedServer(serverId)) {
			throw adoptedRefusal("run provisioning jobs");
		}
		const scope = options.scope ?? null;
		const pauseExempt = await this.isPauseExempt(serverId);
		if (this.startsPaused && !pauseExempt && startsGame({ action, scope })) {
			await this.onStartHeld?.(serverId);
		}
		// #64: find-or-create runs once per server at a time across every API
		// process, so two parallel requests queue one job, not two.
		return await waitWithLease(`enqueue:${serverId}`, ENQUEUE_LEASE_MS, () =>
			this.findOrCreate(serverId, action, options, pauseExempt)
		);
	}

	private async findOrCreate(
		serverId: string,
		action: ProvisionAction,
		options: EnqueueOptions,
		pauseExempt: boolean
	): Promise<ProvisionJobDoc> {
		const scope = options.scope ?? null;
		// A queued full job applies the whole stack, network settings included.
		const existing = await ProvisionJob.findOne(
			scope === "network"
				? { serverId: toObjectId(serverId), status: "queued" }
				: {
						action,
						scope: { $ne: "network" },
						serverId: toObjectId(serverId),
						status: "queued",
					}
		)
			.select("-log")
			.exec();
		if (existing) {
			let changed = false;
			if (options.context && !existing.context) {
				existing.context = options.context;
				changed = true;
			}
			// v4 F11: a rollout counts the queued job it was merged into.
			if (options.rolloutId && !existing.rolloutId) {
				existing.rolloutId = options.rolloutId;
				changed = true;
			}
			if (changed) {
				await existing.save();
			}
			return existing;
		}
		const job = await ProvisionJob.create({
			action,
			context: options.context ?? null,
			maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
			...(pauseExempt ? { pauseExempt: true } : {}),
			priority: options.priority ?? defaultJobPriority(action, scope),
			rolloutId: options.rolloutId ?? null,
			runAfter: options.runAfter ?? new Date(),
			scope,
			serverId: toObjectId(serverId),
			status: "queued",
		});
		this.notifyQueued(job);
		return job;
	}

	/**
	 * Cancel every queued (not running) job of a server, except a destroy:
	 * once a deletion is queued, no wake, hibernate, suspension or network
	 * change may call it off (#64).
	 */
	async cancelQueued(serverId: string, reason: string): Promise<number> {
		const result = await ProvisionJob.updateMany(
			{
				action: { $ne: "destroy" },
				serverId: toObjectId(serverId),
				status: "queued",
			},
			{ $set: { error: reason, finishedAt: new Date(), status: "canceled" } }
		).exec();
		return result.modifiedCount;
	}

	async hasPendingJob(
		serverId: string,
		actions?: ProvisionAction[]
	): Promise<boolean> {
		const filter: Record<string, unknown> = {
			serverId: toObjectId(serverId),
			status: { $in: ["queued", "running"] },
		};
		if (actions) {
			filter.action = { $in: actions };
		}
		return (await ProvisionJob.exists(filter).exec()) !== null;
	}

	/** Whether a not-yet-started (queued) job exists for the server. */
	async hasQueuedJob(serverId: string): Promise<boolean> {
		return (
			(await ProvisionJob.exists({
				serverId: toObjectId(serverId),
				status: "queued",
			}).exec()) !== null
		);
	}

	countJobs(serverId: string): Promise<number> {
		return ProvisionJob.countDocuments({
			serverId: toObjectId(serverId),
		}).exec();
	}

	/** Newest jobs of a server, without their logs (v3 H8). */
	list(serverId: string, limit = 20): Promise<ProvisionJobLean[]> {
		return jobListQuery(serverId, limit).lean<ProvisionJobLean[]>().exec();
	}

	/** One job of a server with its full (redacted) log; null when unknown. */
	findForServer(
		serverId: string,
		jobId: string
	): Promise<(ProvisionJobFields & { _id: Types.ObjectId }) | null> {
		if (!isObjectIdString(jobId)) {
			return Promise.resolve(null);
		}
		return ProvisionJob.findOne({
			_id: toObjectId(jobId),
			serverId: toObjectId(serverId),
		})
			.lean<ProvisionJobFields & { _id: Types.ObjectId }>()
			.exec();
	}

	/**
	 * Atomically claim the next runnable job: the oldest queued job of a server
	 * that has no running job, whose `runAfter` has passed. Only the oldest
	 * queued job of each server is eligible so actions keep their order.
	 */
	async claimNext(
		workerId: string,
		now = new Date(),
		/** v5 M3: claim only these actions (low Hetzner API budget). */
		actions: readonly ProvisionAction[] | null = null
	): Promise<ProvisionJobDoc | null> {
		const busy = await ProvisionJob.distinct("serverId", {
			status: "running",
		}).exec();
		for (const candidate of await scanClaimable(busy, now, {
			actions,
			holdStarts: this.startsPaused,
			limit: this.scanLimit,
		})) {
			const claimed = await ProvisionJob.findOneAndUpdate(
				{ _id: candidate._id, status: "queued" },
				{
					$inc: { attempts: 1 },
					$set: {
						error: null,
						lockedAt: now,
						lockedBy: workerId,
						startedAt: now,
						status: "running",
					},
				},
				{ returnDocument: "after" }
			).exec();
			if (!claimed) {
				continue;
			}
			// Guard against a concurrent worker that claimed another job of the same server.
			const other = await ProvisionJob.exists({
				_id: { $ne: claimed._id },
				lockedAt: { $lte: now },
				serverId: claimed.serverId,
				status: "running",
			}).exec();
			if (other) {
				await this.unclaim(claimed._id);
				continue;
			}
			return claimed;
		}
		return null;
	}

	/** Put a claimed job back in the queue as if it had not been claimed. */
	private async unclaim(jobId: Types.ObjectId): Promise<void> {
		await ProvisionJob.updateOne(
			{ _id: jobId, status: "running" },
			{
				$inc: { attempts: -1 },
				$set: {
					lockedAt: null,
					lockedBy: null,
					startedAt: null,
					status: "queued",
				},
			}
		).exec();
	}

	/** Only read while paused: whether the server's jobs skip the hold. */
	private async isPauseExempt(serverId: string): Promise<boolean> {
		if (!this.startsPaused) {
			return false;
		}
		return (await this.pauseExempt?.(serverId)) ?? false;
	}

	private async cancelClaimed(
		jobId: Types.ObjectId,
		reason: string
	): Promise<void> {
		await ProvisionJob.updateOne(
			{ _id: jobId, status: "running" },
			{ $set: { error: reason, finishedAt: new Date(), status: "canceled" } }
		).exec();
	}

	/**
	 * Always: any job of an adopted server is canceled with
	 * {@link ADOPTED_JOB_REASON} (whatever queued it), and a start job of a
	 * server that may not start (`startRefusal`) is canceled.
	 *
	 * Starts paused: a claimed job the queue holds ({@link heldWhileStartsPaused})
	 * goes back to the queue untouched before anything of it runs, and a
	 * network redeploy that could bring its VM up (`networkJobMayStart`) is
	 * canceled with {@link NETWORK_JOB_DROPPED_REASON}. Returns whether the
	 * job must not run.
	 */
	async holdBack(
		job: Pick<
			ProvisionJobDoc,
			"_id" | "action" | "pauseExempt" | "scope" | "serverId"
		>
	): Promise<boolean> {
		if (await adoptedServer(job.serverId.toString())) {
			await this.cancelClaimed(job._id, ADOPTED_JOB_REASON);
			return true;
		}
		const refusal = startsGame(job)
			? await this.startRefusal?.(job.serverId.toString())
			: null;
		if (refusal) {
			await this.cancelClaimed(job._id, refusal);
			return true;
		}
		if (!this.startsPaused || job.pauseExempt) {
			return false;
		}
		if (
			job.scope === "network" &&
			(await this.networkJobMayStart?.(job.serverId.toString()))
		) {
			await this.cancelClaimed(job._id, NETWORK_JOB_DROPPED_REASON);
			return true;
		}
		const next = await ProvisionJob.findOne({
			_id: { $ne: job._id },
			serverId: job.serverId,
			status: "queued",
		})
			.sort({ createdAt: 1 })
			.select({ action: 1, scope: 1 })
			.lean<{ action?: ProvisionAction; scope?: "network" | null }>()
			.exec();
		if (!heldWhileStartsPaused(job, next)) {
			return false;
		}
		await this.unclaim(job._id);
		return true;
	}

	/**
	 * Requeue jobs left "running" by a crashed or restarted worker: those of
	 * this host's other processes whose heartbeat (every 30 s) stopped more
	 * than `hostStaleMs` ago, and any job whose lock is older than `staleMs`.
	 * #64: a live process on the same host keeps its jobs (its heartbeat is
	 * fresh), so a rolling restart never runs one job twice. A job already
	 * out of attempts is failed instead of requeued, so a job that crashes
	 * its process at the same step is not retried forever.
	 */
	recoverStale(
		hostPrefix: string | null,
		currentWorkerId: string,
		staleMs: number,
		hostStaleMs = HOST_STALE_MS
	): Promise<number> {
		return recoverStaleJobs(hostPrefix, currentWorkerId, staleMs, hostStaleMs);
	}
}
