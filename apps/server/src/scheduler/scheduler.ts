import { hostname } from "node:os";

import { isObjectIdString } from "@alchemy/db/ids";
import { Schedule, type ScheduleDoc } from "@alchemy/db/models/schedule.model";
import {
	MIN_SCHEDULE_INTERVAL_MS,
	type ScheduleRunStatus,
} from "@alchemy/shared/schedules";

import { conflict, notFound, serviceUnavailable } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { logActivity } from "../services/activity";
import { publishSchedules } from "../services/schedule-access";
import {
	type EngineTriggerKind,
	ScheduleTriggerEngine,
	scheduleTriggerEngine,
	setScheduleTriggerEngine,
} from "../services/schedule-triggers";
import { unlocked } from "./claims";
import { deferRun, resumeDeferredRuns } from "./deferred-runs";
import { claimDue, type RunStart } from "./due-runs";
import { endLostRuns } from "./lost-runs";
import { skipMissedRuns } from "./missed-runs";
import { claimParked, parkedRunEnd, parkRun } from "./parked-runs";
import { RunLog } from "./run-log";
import { endWithoutRights, mayRun } from "./run-rights";
import {
	DEFAULT_STEP_TIMINGS,
	runSteps,
	type StepDeps,
	type StepTimings,
} from "./steps";

const log = createLogger("scheduler");

const DEFAULT_TICK_MS = 15_000;
/** Run lock lease; refreshed by the heartbeat while the run is active. */
export const SCHEDULE_LEASE_MS = 2 * 60_000;
const HEARTBEAT_MS = 30_000;
const MAX_CLAIMS_PER_TICK = 50;

export interface SchedulerOptions {
	instanceId?: string;
	leaseMs?: number;
	tickMs?: number;
	timings?: Partial<StepTimings>;
}

interface ActiveRun {
	abort: AbortController;
	done: Promise<void>;
}

/** The log a run begins with: what started it, or its log before a restart. */
function openingLog(
	schedule: ScheduleDoc,
	{ parked, triggered }: RunStart
): string {
	if (parked) {
		return schedule.lastRun?.log ?? "";
	}
	// Batch 2: say what started a triggered run.
	return triggered ? `Started: ${triggered.cause}` : "";
}

/**
 * Runs scheduled tasks (F2). Each tick atomically claims due schedules
 * (one `findOneAndUpdate` per schedule: whoever sets `lockedBy` runs it),
 * advances `nextRunAt` at claim time so a crash never re-runs the same
 * slot, and releases the lock when the run finishes. A slot missed by more
 * than MISSED_RUN_GRACE_MS is recorded as skipped; the next one runs.
 */
export class Scheduler {
	readonly instanceId: string;
	private readonly deps: StepDeps;
	private readonly tickMs: number;
	private readonly leaseMs: number;
	private readonly timings: StepTimings;
	private readonly active = new Map<string, ActiveRun>();
	private timer: ReturnType<typeof setInterval> | null = null;
	private heartbeat: ReturnType<typeof setInterval> | null = null;
	private ticking: Promise<number> | null = null;
	private closing = false;
	/** Batch 2: turns server events and run ends into triggered runs. */
	private triggers: ScheduleTriggerEngine | null = null;

	constructor(deps: StepDeps, options: SchedulerOptions = {}) {
		this.deps = deps;
		this.instanceId =
			options.instanceId ??
			`${hostname()}:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;
		this.tickMs = options.tickMs ?? DEFAULT_TICK_MS;
		this.leaseMs = options.leaseMs ?? SCHEDULE_LEASE_MS;
		this.timings = { ...DEFAULT_STEP_TIMINGS, ...options.timings };
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.closing = false;
		this.triggers = new ScheduleTriggerEngine({
			defer: deferRun,
			run: (input) => this.runTriggered(input),
		});
		setScheduleTriggerEngine(this.triggers);
		this.timer = setInterval(() => {
			this.tick().catch((error) =>
				log.error("scheduler tick failed", { error: errorMessage(error) })
			);
		}, this.tickMs);
		this.heartbeat = setInterval(
			() => {
				this.extendLeases().catch((error) =>
					log.warn("schedule lease refresh failed", {
						error: errorMessage(error),
					})
				);
			},
			Math.min(HEARTBEAT_MS, Math.max(1000, this.leaseMs / 4))
		);
		this.tick().catch(() => undefined);
	}

	/** Stop claiming; running runs are parked (or interrupted in a step). */
	async stop(): Promise<void> {
		this.closing = true;
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		// The engine stays until the runs have ended: it keeps their "after"
		// runs, and the delayed ones, for the next instance.
		const handedOver = this.triggers?.stop();
		if (this.triggers && scheduleTriggerEngine() === this.triggers) {
			setScheduleTriggerEngine(null);
		}
		for (const run of this.active.values()) {
			run.abort.abort();
		}
		// A run claimed by this last tick is parked at once (see launch).
		await this.ticking?.catch(() => undefined);
		await this.drain();
		await handedOver;
		this.triggers = null;
		if (this.heartbeat) {
			clearInterval(this.heartbeat);
			this.heartbeat = null;
		}
	}

	/** Wait for every active run (tests). */
	async drain(): Promise<void> {
		await Promise.allSettled([...this.active.values()].map((run) => run.done));
	}

	get runningCount(): number {
		return this.active.size;
	}

	/** Claim and start every due schedule. Returns the number started. */
	async tick(now = new Date()): Promise<number> {
		if (this.ticking || this.closing) {
			return 0;
		}
		this.ticking = this.runTick(now);
		try {
			return await this.ticking;
		} finally {
			this.ticking = null;
		}
	}

	private async runTick(now: Date): Promise<number> {
		let started = 0;
		// Before the claims, so a lost run is recorded and not overwritten.
		await endLostRuns(this.deps.bus, now, [...this.active.keys()]);
		while (started < MAX_CLAIMS_PER_TICK && !this.closing) {
			const lock = {
				lockedBy: this.instanceId,
				lockedUntil: new Date(now.getTime() + this.leaseMs),
			};
			const claimed = (await claimParked(lock)) ?? (await claimDue(lock, now));
			if (!claimed) {
				break;
			}
			this.launch(claimed.schedule, claimed.start);
			started += 1;
		}
		await skipMissedRuns(this.deps.bus, now);
		if (!this.closing) {
			started += await resumeDeferredRuns(now, (run) => this.runTriggered(run));
		}
		this.lastTickAt = new Date();
		return started;
	}

	/**
	 * "Run now": claim with the same lock (without the `nextRunAt` condition)
	 * and execute in the background. 409 `busy` while a run holds the lock.
	 */
	async runNow(scheduleId: string, userId: string): Promise<ScheduleDoc> {
		if (!isObjectIdString(scheduleId)) {
			throw notFound("Schedule not found");
		}
		if (this.closing) {
			throw serviceUnavailable("The scheduler is shutting down, retry shortly");
		}
		const now = new Date();
		const claimed = await Schedule.findOneAndUpdate(
			{ _id: scheduleId, ...unlocked(now) },
			{
				$set: {
					lastRun: {
						finishedAt: null,
						log: "",
						startedAt: now,
						status: "running",
						trigger: "manual",
					},
					lockedBy: this.instanceId,
					lockedUntil: new Date(now.getTime() + this.leaseMs),
				},
			},
			{ returnDocument: "after" }
		).exec();
		if (!claimed) {
			if (await Schedule.exists({ _id: scheduleId }).exec()) {
				throw conflict("This schedule is already running", "busy");
			}
			throw notFound("Schedule not found");
		}
		this.launch(claimed, { manualUserId: userId });
		return claimed;
	}

	/**
	 * Batch 2 triggers: claim one event or "after" run with the same lock as
	 * a cron run, in one `findOneAndUpdate`, so two events, two replicas or a
	 * restart never start the same schedule twice. The claim also needs the
	 * last run to have ended at least MIN_SCHEDULE_INTERVAL_MS ago
	 * (`triggerSpacingOk`); an event inside that window is dropped and
	 * counted in `triggerDropped`, never queued. The run then goes through
	 * `launch` like every other run: same creator check, steps and log.
	 */
	async runTriggered(input: {
		cause: string;
		depth: number;
		kind: EngineTriggerKind;
		scheduleId: string;
	}): Promise<boolean> {
		if (this.closing || !isObjectIdString(input.scheduleId)) {
			return false;
		}
		const now = new Date();
		const cutoff = new Date(now.getTime() - MIN_SCHEDULE_INTERVAL_MS);
		const claimed = await Schedule.findOneAndUpdate(
			{
				_id: input.scheduleId,
				$and: [
					unlocked(now),
					{
						$or: [
							{ lastRun: null },
							{ "lastRun.finishedAt": { $lte: cutoff } },
							{
								"lastRun.finishedAt": null,
								"lastRun.startedAt": { $lte: cutoff },
							},
						],
					},
				],
				enabled: true,
				"trigger.kind": input.kind,
			},
			{
				$set: {
					lastRun: {
						finishedAt: null,
						log: "",
						startedAt: now,
						status: "running",
						// Old clients parse "schedule" | "manual" only.
						trigger: "schedule",
					},
					lockedBy: this.instanceId,
					lockedUntil: new Date(now.getTime() + this.leaseMs),
				},
			},
			{ returnDocument: "after" }
		).exec();
		if (!claimed) {
			const counted = await Schedule.updateOne(
				{ _id: input.scheduleId, enabled: true, "trigger.kind": input.kind },
				{ $inc: { triggerDropped: 1 } }
			).exec();
			if (counted.modifiedCount > 0) {
				log.info("schedule trigger dropped: running or too soon", {
					cause: input.cause,
					scheduleId: input.scheduleId,
				});
			}
			return false;
		}
		this.launch(claimed, {
			triggered: { cause: input.cause, depth: input.depth },
		});
		return true;
	}

	private launch(schedule: ScheduleDoc, start: RunStart): void {
		const id = schedule._id.toString();
		const abort = new AbortController();
		if (this.closing) {
			abort.abort();
		}
		const done = this.execute(schedule, abort.signal, start)
			.catch((error) =>
				log.error("schedule run crashed", {
					error: errorMessage(error),
					scheduleId: id,
				})
			)
			.finally(() => this.active.delete(id));
		this.active.set(id, { abort, done });
	}

	/** Last completed tick (v3 H12 readiness); null before the first. */
	lastTickAt: Date | null = null;

	/** Tick interval (readiness: stale after 3x). */
	get intervalMs(): number {
		return this.tickMs;
	}

	private async execute(
		schedule: ScheduleDoc,
		signal: AbortSignal,
		start: RunStart
	): Promise<void> {
		const { manualUserId, parked } = start;
		const { instanceId } = this;
		const { bus } = this.deps;
		const id = schedule._id;
		const serverId = schedule.serverId.toString();
		// v3 H6: the run needs this user's permissions, now and before each step.
		const runAs = parked?.runAs ?? manualUserId ?? schedule.userId;
		const steps = parked?.steps ?? schedule.steps;
		const runLog = new RunLog(
			{ bus, id, instanceId },
			openingLog(schedule, start)
		);
		const mayGoOn = () => mayRun(serverId, runAs, steps);
		const endLost = (begun: boolean) =>
			endWithoutRights(bus, {
				begun,
				instanceId,
				log: runLog.text,
				manual: manualUserId !== undefined,
				runAs,
				schedule,
			});
		if (!(await mayGoOn())) {
			await endLost(parked !== undefined);
			return;
		}
		await publishSchedules(bus, [schedule]);
		const ended = parked && parkedRunEnd(schedule.enabled, parked);
		if (ended) {
			runLog.add(ended.line);
			await this.finish(schedule, start, ended.status, runLog);
			return;
		}
		if (parked) {
			runLog.add("Continued after a platform restart");
		}
		const outcome = await runSteps(
			{
				deps: this.deps,
				log: (line) => runLog.add(line),
				mayGoOn,
				signal,
				timings: this.timings,
			},
			{
				from: parked,
				id: id.toString(),
				name: schedule.name,
				onlyWhenEmpty: schedule.onlyWhenEmpty,
				serverId,
				steps,
				timezone: schedule.timezone,
			}
		);
		await runLog.settled();
		if (outcome.lostRights) {
			await endLost(true);
			return;
		}
		if (outcome.parked) {
			const waits = await parkRun(
				{ id, instanceId, log: runLog.text },
				{ point: outcome.parked, runAs, steps, triggered: start.triggered }
			);
			if (waits) {
				await publishSchedules(bus, [waits]);
				return;
			}
			runLog.add("Interrupted");
		}
		await this.finish(schedule, start, outcome.status, runLog);
	}

	/** Record the end of a run, then start the schedules set to run after it. */
	private async finish(
		schedule: ScheduleDoc,
		{ manualUserId, triggered }: RunStart,
		status: ScheduleRunStatus,
		runLog: RunLog
	): Promise<void> {
		await runLog.settled();
		const id = schedule._id;
		const serverId = schedule.serverId.toString();
		const trigger = schedule.lastRun?.trigger ?? "schedule";
		const finished = await Schedule.findOneAndUpdate(
			{ _id: id, lockedBy: this.instanceId },
			{
				$set: {
					"lastRun.finishedAt": new Date(),
					"lastRun.log": runLog.text,
					"lastRun.status": status,
					lockedBy: null,
					lockedUntil: null,
				},
			},
			{ returnDocument: "after" }
		).exec();
		if (finished) {
			await publishSchedules(this.deps.bus, [finished]);
		} else {
			log.warn("schedule lock lost before the run finished", {
				scheduleId: id.toString(),
			});
		}
		await logActivity({
			message: `Schedule "${schedule.name}" ${status}${trigger === "manual" ? " (run now)" : ""}${triggered ? ` (${triggered.cause})` : ""}`,
			metadata: {
				createdBy: schedule.userId,
				scheduleId: id.toString(),
				status,
				trigger,
				...(manualUserId ? { triggeredBy: manualUserId } : {}),
				...(triggered ? { cause: triggered.cause } : {}),
			},
			serverId,
			type: "schedule.run",
			userId: null,
		});
		// Batch 2: schedules set to run after this one.
		await this.triggers
			?.runFinished({
				depth: triggered?.depth ?? 0,
				scheduleId: id.toString(),
				serverId,
				status,
			})
			.catch((error) =>
				log.warn("after trigger failed", {
					error: errorMessage(error),
					scheduleId: id.toString(),
				})
			);
	}

	/** Refresh the lease of every run this instance holds. */
	private async extendLeases(): Promise<void> {
		if (this.active.size === 0) {
			return;
		}
		await Schedule.updateMany(
			{ _id: { $in: [...this.active.keys()] }, lockedBy: this.instanceId },
			{ $set: { lockedUntil: new Date(Date.now() + this.leaseMs) } }
		).exec();
	}
}
