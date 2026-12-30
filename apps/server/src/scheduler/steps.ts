import { toObjectId } from "@alchemy/db/ids";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import type { PowerState } from "@alchemy/shared/protocol";
import {
	renderBackupName,
	SCHEDULE_LOG_MAX_CHARS,
	type ScheduleRunStatus,
	type ScheduleStep,
} from "@alchemy/shared/schedules";

import type { BillingService } from "../billing/service";
import { toApiHttpError } from "../lib/errors";
import {
	NO_CONSOLE_INPUT_MESSAGE,
	takesConsoleCommands,
} from "../lib/game-rules";
import { isStartsPausedError } from "../lib/starts-paused";
import type { JobQueue } from "../provisioner/queue";
import type { ServerBus } from "../realtime/bus";
import type { OffsiteBackupService } from "../services/offsite-backups";
import {
	performPower,
	queueHibernate,
	queueWake,
	type WakeDeps,
} from "../services/power";
import type { ServerStore } from "../services/server-store";
import {
	type SteamUpdateDeps,
	steamUpdateStep,
} from "../services/steam-updates";
import type { TunnelHub } from "../tunnel/hub";
import { RpcError, rpcTimeoutFor } from "../tunnel/rpc";
import {
	checkBackupChanges,
	finishedRunStatus,
	skippedBackupCount,
} from "./backup-changes";
import { rotateBackups, waitForBackup } from "./backup-wait";
import { copyBackupOffsite } from "./offsite-copy";
import { StepFailure, StepSkipped } from "./step-errors";
import { type ResumePoint, runWait, stopBeforeStep } from "./step-pause";
import { sleep } from "./step-sleep";

export interface StepDeps {
	/** Wake gate (`canRun`) shared with every other way of waking. */
	billing: Pick<BillingService, "canRun">;
	bus: ServerBus;
	/** #117: pays a Flex server's first hour before a wake step. */
	flex?: WakeDeps["flex"];
	hub: Pick<
		TunnelHub,
		"call" | "hasFeature" | "isConnected" | "waitForConnection"
	>;
	/** v4 F2: offsite copies of backup steps with `offsite: true`. */
	offsite?: Pick<
		OffsiteBackupService,
		"enabled" | "rotateSchedule" | "upload"
	> &
		/** Add-on backup storage: steps without `offsite` copy when the server says so. */
		Partial<Pick<OffsiteBackupService, "autoOffsite">>;
	queue: JobQueue;
	/** Parity gap 23: the "Update game" step (absent: the step fails). */
	steamUpdates?: SteamUpdateDeps;
	store: ServerStore;
}

export interface StepTimings {
	/** Wait for the agent after a wake / start (default 10 min). */
	agentWaitMs: number;
	/** Wait for a backup to finish (default 30 min). */
	backupWaitMs: number;
	/** Poll interval of provision jobs (default 5 s). */
	jobPollMs: number;
	/** Wait for a provision job (default 20 min). */
	jobWaitMs: number;
	/** Permission check interval during a wait step (default 30 s). */
	rightsCheckMs?: number;
}

export const DEFAULT_STEP_TIMINGS: StepTimings = {
	agentWaitMs: 10 * 60_000,
	backupWaitMs: 30 * 60_000,
	jobPollMs: 5000,
	jobWaitMs: 20 * 60_000,
};

export interface RunnableSchedule {
	/** Go on with an earlier run instead of starting at the first step. */
	from?: ResumePoint;
	/** Schedule id: tags backups for `keepLast` rotation (v3 H9). */
	id?: string;
	name: string;
	onlyWhenEmpty: boolean;
	serverId: string;
	steps: ScheduleStep[];
	timezone: string;
}

export interface StepContext {
	deps: StepDeps;
	/** Append a log line (the scheduler persists + publishes it). */
	log: (line: string) => void;
	/** Asked before every later step: may the run's user still run the steps? */
	mayGoOn?: () => Promise<boolean>;
	signal: AbortSignal;
	timings: StepTimings;
}

export interface RunOutcome {
	/** The run's user lost the permissions; the rest did not run. */
	lostRights?: boolean;
	/** Stopped by a shutdown at a point where the run can go on later. */
	parked?: ResumePoint;
	status: Exclude<ScheduleRunStatus, "running">;
}

/** v8: server statuses in which the game data can not change (asleep or suspended). */
const ASLEEP_STATUSES: ReadonlySet<string> = new Set([
	"hibernated",
	"hibernating",
	"suspended",
]);

/** v8: log line of a backup step skipped on a sleeping server. */
export const SERVER_ASLEEP_MESSAGE =
	"The server is asleep: nothing changed since it went to sleep";

/** Game process states in which nobody can be connected. */
const GAME_DOWN_STATES: ReadonlySet<PowerState> = new Set([
	"crashed",
	"installing",
	"stopped",
]);

/** Append a line to a run log, keeping the most recent SCHEDULE_LOG_MAX_CHARS. */
export function appendLog(log: string, line: string): string {
	const next = log ? `${log}\n${line}` : line;
	if (next.length <= SCHEDULE_LOG_MAX_CHARS) {
		return next;
	}
	const tail = next.slice(next.length - SCHEDULE_LOG_MAX_CHARS + 40);
	const newline = tail.indexOf("\n");
	return `[… earlier lines truncated …]\n${newline >= 0 ? tail.slice(newline + 1) : tail}`;
}

function describeError(error: unknown): string {
	if (error instanceof RpcError && error.code === "agent_offline") {
		return "Server is not running";
	}
	if (error instanceof Error && error.message) {
		return error.message;
	}
	return toApiHttpError(error).message;
}

async function loadServer(
	deps: StepDeps,
	serverId: string
): Promise<GameServerDoc> {
	const server = await deps.store.findById(serverId);
	if (
		!server ||
		server.status === "deleted" ||
		server.desiredState === "deleted"
	) {
		throw new StepFailure("Server no longer exists");
	}
	return server;
}

/**
 * Players online right now (hibernated / offline servers and a stopped game
 * count as empty). Throws when the count is unknown while the game is up.
 */
export async function onlinePlayers(
	deps: StepDeps,
	server: GameServerDoc
): Promise<number> {
	const serverId = server._id.toString();
	if (
		server.status === "hibernated" ||
		server.status === "suspended" ||
		!deps.hub.isConnected(serverId)
	) {
		return 0;
	}
	if (deps.hub.hasFeature(serverId, "players")) {
		const snapshot = await deps.hub.call(serverId, "players.list", {});
		if (snapshot.supported) {
			return snapshot.online;
		}
	}
	// Unsupported snapshot (query failed) or an old agent: never read an
	// unknown count as 0 while the game may have players connected.
	const status = await deps.hub.call(serverId, "status.get", {});
	if (GAME_DOWN_STATES.has(status.state)) {
		return 0;
	}
	const online = status.stats?.players?.online;
	if (online === undefined) {
		throw new StepFailure("Could not determine online players");
	}
	return online;
}

/** Poll until no job of `actions` is pending; fail when the newest one failed. */
async function waitForJobs(
	ctx: StepContext,
	serverId: string,
	actions: ProvisionAction[]
): Promise<void> {
	const deadline = Date.now() + ctx.timings.jobWaitMs;
	while (await ctx.deps.queue.hasPendingJob(serverId, actions)) {
		if (Date.now() > deadline) {
			throw new StepFailure(
				`Timed out after ${Math.round(ctx.timings.jobWaitMs / 60_000)} min waiting for ${actions.join("/")}`
			);
		}
		await sleep(ctx.timings.jobPollMs, ctx.signal);
	}
	const last = await ProvisionJob.findOne({
		action: { $in: actions },
		serverId: toObjectId(serverId),
	})
		.sort({ createdAt: -1 })
		.select({ action: 1, error: 1, status: 1 })
		.lean()
		.exec();
	if (last?.status === "failed") {
		throw new StepFailure(
			`${last.action} failed: ${(last.error ?? "unknown error").slice(0, 300)}`
		);
	}
}

async function waitForAgent(ctx: StepContext, serverId: string): Promise<void> {
	const connected = await ctx.deps.hub.waitForConnection(
		serverId,
		ctx.timings.agentWaitMs,
		ctx.signal
	);
	if (!connected) {
		throw new StepFailure(
			ctx.signal.aborted
				? "Interrupted"
				: "The server did not come online in time"
		);
	}
}

/** A `backup` step: create, wait, then rotate with `keepLast` (v3 H9). */
async function runBackupStep(
	ctx: StepContext,
	schedule: RunnableSchedule,
	step: Extract<ScheduleStep, { type: "backup" }>
): Promise<string> {
	const { deps } = ctx;
	const { serverId } = schedule;
	if (!deps.hub.isConnected(serverId)) {
		// v8: a sleeping server has nothing new to back up (its data did not
		// change since the sleep). Awake but unreachable still fails.
		const asleep = await loadServer(deps, serverId);
		if (ASLEEP_STATUSES.has(asleep.status)) {
			throw new StepSkipped(SERVER_ASLEEP_MESSAGE);
		}
		throw new StepFailure("Server is not running");
	}
	// Parity gap 5: "only if something changed" (no backup, no rotation).
	const changes = await checkBackupChanges(deps.hub, schedule, step);
	if (changes.skip) {
		return changes.line;
	}
	const server = await loadServer(deps, serverId);
	const name = renderBackupName(step.nameTemplate, {
		date: new Date(),
		scheduleName: schedule.name,
		serverName: server.name,
		timezone: schedule.timezone,
	});
	// v3 H9: agents with "disk-events" tag backups with the schedule.
	const tagged =
		schedule.id !== undefined && deps.hub.hasFeature(serverId, "disk-events");
	const rotateId =
		step.keepLast !== undefined && tagged ? schedule.id : undefined;
	let removed = 0;
	if (rotateId !== undefined && step.keepLast !== undefined) {
		// Make room first: the agent refuses a create once it holds
		// AGENT_MAX_BACKUPS, which would otherwise wedge the schedule for good.
		removed += await rotateBackups(
			deps,
			serverId,
			rotateId,
			step.keepLast - 1,
			{ onlyWhenFull: true }
		);
	}
	const backup = await waitForBackup(ctx, serverId, () =>
		deps.hub.call(
			serverId,
			"backup.create",
			tagged ? { name, scheduleId: schedule.id } : { name },
			{ timeoutMs: rpcTimeoutFor("backup.create") }
		)
	);
	if (backup.status !== "ready") {
		throw new StepFailure(
			`Backup "${name}" failed${backup.error ? `: ${backup.error}` : ""}`
		);
	}
	let summary = `${name} (${Math.round(backup.sizeBytes / 1024 / 1024)} MiB)`;
	if (changes.note) {
		summary += `; ${changes.note}`;
	}
	summary += await copyBackupOffsite(deps, schedule, backup.id, step);
	if (rotateId === undefined || step.keepLast === undefined) {
		return summary;
	}
	removed += await rotateBackups(deps, serverId, rotateId, step.keepLast);
	return removed > 0
		? `${summary}; removed ${removed} older backup${removed === 1 ? "" : "s"} of this schedule`
		: summary;
}

async function runStep(
	ctx: StepContext,
	schedule: RunnableSchedule,
	step: Exclude<ScheduleStep, { type: "wait" }>
): Promise<string> {
	const { deps } = ctx;
	const { serverId } = schedule;
	switch (step.type) {
		case "power": {
			const server = await loadServer(deps, serverId);
			const result = await performPower(deps, server, step.action, null);
			if (result.queued === "wake") {
				await waitForJobs(ctx, serverId, ["wake"]);
				await waitForAgent(ctx, serverId);
				return "woke the server from hibernation";
			}
			return `${step.action} sent`;
		}
		case "command": {
			// More games: a game that reads no stdin has no console commands.
			const server = await loadServer(deps, serverId);
			if (!takesConsoleCommands(server.gameId)) {
				throw new StepFailure(NO_CONSOLE_INPUT_MESSAGE);
			}
			if (!deps.hub.isConnected(serverId)) {
				throw new StepFailure("Server is not running");
			}
			await deps.hub.call(serverId, "console.command", {
				command: step.command,
			});
			return step.command;
		}
		case "backup":
			return await runBackupStep(ctx, schedule, step);
		case "hibernate": {
			const server = await loadServer(deps, serverId);
			const { queued } = await queueHibernate(deps, server, null, {
				message: `Hibernation requested by schedule "${schedule.name}"`,
			});
			await waitForJobs(ctx, serverId, ["hibernate"]);
			return queued ? "hibernated" : "already hibernated";
		}
		case "wake": {
			const server = await loadServer(deps, serverId);
			if (["active", "installing"].includes(server.status)) {
				return "already running";
			}
			if (server.status !== "waking") {
				await queueWake(deps, server, null, {
					message: `Wake requested by schedule "${schedule.name}"`,
					source: "schedule",
				});
			}
			await waitForJobs(ctx, serverId, ["wake"]);
			await waitForAgent(ctx, serverId);
			return "server is online";
		}
		case "steam_update":
			return await steamUpdateStep(
				deps.steamUpdates,
				await loadServer(deps, serverId)
			);
		default:
			throw new StepFailure(`Unknown step ${(step as { type: string }).type}`);
	}
}

/** Log a step that ended the run; v8: a {@link StepSkipped} skips it instead of failing. */
function stepStopped(
	ctx: StepContext,
	prefix: string,
	error: unknown,
	remaining: number
): RunOutcome {
	// Starts paused: a step that would start the game skips the run, with
	// the pause text in the run log and no failure alert.
	const asleep = error instanceof StepSkipped || isStartsPausedError(error);
	ctx.log(
		asleep
			? `${prefix}: skipped: ${(error as Error).message}`
			: `${prefix}: failed: ${describeError(error)}`
	);
	if (remaining > 0) {
		ctx.log(`${remaining} remaining step${remaining === 1 ? "" : "s"} skipped`);
	}
	return { status: asleep ? "skipped" : "failed" };
}

/** `onlyWhenEmpty`: the outcome that ends the run, or null to go ahead. */
async function endedByPlayers(
	ctx: StepContext,
	schedule: RunnableSchedule
): Promise<RunOutcome | null> {
	const { from } = schedule;
	const begun = from !== undefined && (from.stepIndex > 0 || from.waiting);
	if (!schedule.onlyWhenEmpty || begun || ctx.signal.aborted) {
		return null;
	}
	try {
		const server = await loadServer(ctx.deps, schedule.serverId);
		const online = await onlinePlayers(ctx.deps, server);
		if (online === 0) {
			return null;
		}
		ctx.log(`Skipped: ${online} player${online === 1 ? "" : "s"} online`);
		return { status: "skipped" };
	} catch (error) {
		ctx.log(`Could not check online players: ${describeError(error)}`);
		return { status: "failed" };
	}
}

/**
 * Execute a schedule's steps in order. The first failing step fails the run;
 * `onlyWhenEmpty` skips the run when players are online, and (v8) a backup
 * step on a sleeping server skips the rest of the run. A shutdown between
 * two steps or during a wait parks the run. Never throws.
 */
export async function runSteps(
	ctx: StepContext,
	schedule: RunnableSchedule
): Promise<RunOutcome> {
	const { from, steps } = schedule;
	const total = steps.length;
	const refused = await endedByPlayers(ctx, schedule);
	if (refused) {
		return refused;
	}
	// Parity gap 5: a run whose every step was a skipped backup is "skipped".
	let skippedBackups = from?.skippedBackups ?? 0;
	const first = from?.stepIndex ?? 0;
	for (const [offset, step] of steps.slice(first).entries()) {
		const index = first + offset;
		const prefix = `[${index + 1}/${total}] ${step.type}`;
		const at = { skippedBackups, stepIndex: index };
		const resumed = offset === 0 ? from : undefined;
		try {
			const stopped = await stopBeforeStep(ctx, at, resumed);
			if (stopped) {
				return stopped;
			}
			if (step.type === "wait") {
				const ended = await runWait(ctx, step.seconds, at, resumed);
				if (ended) {
					return ended;
				}
				ctx.log(`${prefix}: ${step.seconds}s`);
				continue;
			}
			const message = await runStep(ctx, schedule, step);
			ctx.log(`${prefix}: ${message}`);
			skippedBackups += skippedBackupCount(step, message);
		} catch (error) {
			return stepStopped(ctx, prefix, error, total - index - 1);
		}
	}
	return { status: finishedRunStatus(total, skippedBackups) };
}
