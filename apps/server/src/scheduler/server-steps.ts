import { toObjectId } from "@alchemy/db/ids";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { PowerAction, ProvisionAction } from "@alchemy/shared/api";

import { performPower, queueHibernate, queueWake } from "../services/power";
import { StepFailure } from "./step-errors";
import { sleep } from "./step-sleep";
import type { RunnableSchedule, StepContext, StepDeps } from "./steps";

/** Schedule steps that start, stop, wake or hibernate the server. */

/** Statuses in which the server is up. */
const UP_STATUSES: ReadonlySet<string> = new Set(["active", "installing"]);

/** The server of a run; fails the step when it was deleted. */
export async function loadServer(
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

/** Poll until no `action` job is pending. */
async function waitWhilePending(
	ctx: StepContext,
	serverId: string,
	action: ProvisionAction
): Promise<void> {
	const deadline = Date.now() + ctx.timings.jobWaitMs;
	while (await ctx.deps.queue.hasPendingJob(serverId, [action])) {
		if (Date.now() > deadline) {
			throw new StepFailure(
				`Timed out after ${Math.round(ctx.timings.jobWaitMs / 60_000)} min waiting for ${action}`
			);
		}
		await sleep(ctx.timings.jobPollMs, ctx.signal);
	}
}

interface NewestJob {
	error?: string | null;
	finishedAt?: Date | null;
	status: string;
}

function newestJob(
	serverId: string,
	action: ProvisionAction
): Promise<NewestJob | null> {
	return ProvisionJob.findOne({ action, serverId: toObjectId(serverId) })
		.sort({ createdAt: -1 })
		.select({ error: 1, finishedAt: 1, status: 1 })
		.lean()
		.exec();
}

/** Called off after `since`; an older canceled job says nothing about this step. */
function wasCalledOff(job: NewestJob | null, since: Date): boolean {
	return (
		job?.status === "canceled" &&
		job.finishedAt instanceof Date &&
		job.finishedAt >= since
	);
}

/**
 * Wait for the job of a step that began at `since`; fail when it failed or
 * was called off.
 */
async function waitForJob(
	ctx: StepContext,
	serverId: string,
	action: ProvisionAction,
	since: Date
): Promise<void> {
	await waitWhilePending(ctx, serverId, action);
	let job = await newestJob(serverId, action);
	if (wasCalledOff(job, since)) {
		// A newer job of the same kind calls off the older one and is queued a
		// moment later: then that one counts.
		await sleep(ctx.timings.jobPollMs, ctx.signal);
		await waitWhilePending(ctx, serverId, action);
		job = await newestJob(serverId, action);
	}
	if (job?.status === "failed") {
		throw new StepFailure(
			`${action} failed: ${(job.error ?? "unknown error").slice(0, 300)}`
		);
	}
	if (wasCalledOff(job, since)) {
		const reason = job?.error ? `: ${job.error.slice(0, 300)}` : "";
		throw new StepFailure(`${action} was called off${reason}`);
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

/**
 * A server that is about to sleep is still "active" while its hibernate job
 * is queued. Let the sleep end first, so the step can wake the server.
 */
async function loadAfterSleep(
	ctx: StepContext,
	serverId: string
): Promise<GameServerDoc> {
	const server = await loadServer(ctx.deps, serverId);
	if (server.desiredState !== "hibernated" || !UP_STATUSES.has(server.status)) {
		return server;
	}
	await waitWhilePending(ctx, serverId, "hibernate");
	return await loadServer(ctx.deps, serverId);
}

/** A `power` step; "start" wakes a sleeping server and waits for it. */
export async function runPowerStep(
	ctx: StepContext,
	serverId: string,
	action: PowerAction
): Promise<string> {
	const since = new Date();
	const server =
		action === "start"
			? await loadAfterSleep(ctx, serverId)
			: await loadServer(ctx.deps, serverId);
	const result = await performPower(ctx.deps, server, action, null);
	if (result.queued === "wake") {
		await waitForJob(ctx, serverId, "wake", since);
		await waitForAgent(ctx, serverId);
		return "woke the server from hibernation";
	}
	return `${action} sent`;
}

/** A `hibernate` step: queue the sleep and wait for its end. */
export async function runHibernateStep(
	ctx: StepContext,
	schedule: RunnableSchedule
): Promise<string> {
	const { serverId } = schedule;
	const since = new Date();
	const server = await loadServer(ctx.deps, serverId);
	const { queued } = await queueHibernate(ctx.deps, server, null, {
		message: `Hibernation requested by schedule "${schedule.name}"`,
	});
	await waitForJob(ctx, serverId, "hibernate", since);
	return queued ? "hibernated" : "already hibernated";
}

/** A `wake` step: queue the wake, then wait for the agent. */
export async function runWakeStep(
	ctx: StepContext,
	schedule: RunnableSchedule
): Promise<string> {
	const { serverId } = schedule;
	const since = new Date();
	const server = await loadAfterSleep(ctx, serverId);
	if (UP_STATUSES.has(server.status)) {
		return "already running";
	}
	if (server.status !== "waking") {
		await queueWake(ctx.deps, server, null, {
			message: `Wake requested by schedule "${schedule.name}"`,
			source: "schedule",
		});
	}
	await waitForJob(ctx, serverId, "wake", since);
	await waitForAgent(ctx, serverId);
	return "server is online";
}
