import type {
	FleetRolloutLean,
	RolloutBatchFields,
} from "@alchemy/db/models/fleet-rollout.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import {
	FLEET_RECONNECT_TIMEOUT_MS,
	type FleetRedeployInputSchema,
} from "@alchemy/shared/fleet";

import { createLogger } from "../lib/logger";
import { logActivity } from "./activity";
import type { ServerLean } from "./fleet-dto";

const log = createLogger("fleet");

/** Count the running batch; finished: halt over the threshold or schedule the next. */
export async function settleBatch(
	rollout: FleetRolloutLean,
	active: RolloutBatchFields,
	batches: RolloutBatchFields[],
	input: ReturnType<typeof FleetRedeployInputSchema.parse>,
	state: Pick<FleetRolloutLean, "haltedReason" | "status">,
	now: Date
): Promise<void> {
	const outcome = await settle(rollout, active, now);
	active.succeeded = outcome.succeeded;
	active.failed = outcome.failed;
	if (outcome.pending > 0) {
		return;
	}
	const total = active.serverIds.length;
	const failedShare = total > 0 ? (outcome.failed / total) * 100 : 0;
	active.status = outcome.failed > 0 ? "failed" : "succeeded";
	if (failedShare > input.maxFailurePercent) {
		state.status = "halted";
		state.haltedReason = "failure_threshold";
		await logActivityForRollout(
			rollout,
			`Rollout halted: ${outcome.failed}/${total} servers failed in batch ${active.index}`
		);
		return;
	}
	const next = batches.find((batch) => batch.status === "pending");
	if (next) {
		next.runAfter = new Date(now.getTime() + input.batchIntervalSeconds * 1000);
	}
}

/** Count a running batch's outcomes. */
async function settle(
	rollout: FleetRolloutLean,
	batch: RolloutBatchFields,
	now: Date
): Promise<{ failed: number; pending: number; succeeded: number }> {
	const jobs = await ProvisionJob.find({
		rolloutId: rollout._id,
		serverId: { $in: batch.serverIds },
	})
		.sort({ createdAt: -1 })
		.select({ finishedAt: 1, serverId: 1, status: 1 })
		.lean()
		.exec();
	const latest = new Map<string, (typeof jobs)[number]>();
	for (const job of jobs) {
		const key = job.serverId.toString();
		if (!latest.has(key)) {
			latest.set(key, job);
		}
	}
	const servers = await GameServer.find({ _id: { $in: batch.serverIds } })
		.select({ _id: 1, agent: 1, agentConnected: 1, status: 1 })
		.lean<Pick<ServerLean, "_id" | "agent" | "agentConnected" | "status">[]>()
		.exec();
	const byId = new Map(
		servers.map((server) => [server._id.toString(), server])
	);
	const counts = { failed: 0, pending: 0, succeeded: 0 };
	for (const serverId of batch.serverIds) {
		const server = byId.get(serverId);
		// A server deleted meanwhile is not counted against the rollout.
		const outcome = server
			? serverOutcome(latest.get(serverId) ?? null, server, rollout, batch, now)
			: "succeeded";
		counts[outcome] += 1;
	}
	return counts;
}

type ServerOutcome = "failed" | "pending" | "succeeded";

/**
 * Outcome of one batch server from its latest rollout job: failed jobs
 * fail, canceled ones (superseded by the owner) count as done, a finished
 * job succeeds once the agent is back on the target build and fails when
 * it is not after FLEET_RECONNECT_TIMEOUT_MS. Without a rollout job (its
 * enqueue failed) the server is judged by its build ({@link judgeByBuild}).
 */
function serverOutcome(
	job: { finishedAt?: Date | null; status: string } | null,
	server: Pick<ServerLean, "agent" | "agentConnected">,
	rollout: Pick<FleetRolloutLean, "targetBuildId">,
	batch: Pick<RolloutBatchFields, "startedAt">,
	now: Date
): ServerOutcome {
	if (!job) {
		return judgeByBuild(server, rollout, batch, now);
	}
	if (job.status === "failed") {
		return "failed";
	}
	if (job.status === "canceled") {
		return "succeeded";
	}
	if (job.status !== "succeeded") {
		return "pending";
	}
	if (
		server.agentConnected &&
		server.agent?.buildId === rollout.targetBuildId
	) {
		return "succeeded";
	}
	return job.finishedAt &&
		now.getTime() - new Date(job.finishedAt).getTime() >
			FLEET_RECONNECT_TIMEOUT_MS
		? "failed"
		: "pending";
}

/**
 * Outcome of a batch server without a rollout job: on the target build is
 * a success; otherwise failed once FLEET_RECONNECT_TIMEOUT_MS passed since
 * the batch started, pending before.
 */
function judgeByBuild(
	server: Pick<ServerLean, "agent" | "agentConnected">,
	rollout: Pick<FleetRolloutLean, "targetBuildId">,
	batch: Pick<RolloutBatchFields, "startedAt">,
	now: Date
): ServerOutcome {
	if (
		server.agentConnected &&
		server.agent?.buildId === rollout.targetBuildId
	) {
		return "succeeded";
	}
	const startedAt = batch.startedAt
		? new Date(batch.startedAt).getTime()
		: null;
	return startedAt !== null &&
		now.getTime() - startedAt > FLEET_RECONNECT_TIMEOUT_MS
		? "failed"
		: "pending";
}

async function logActivityForRollout(
	rollout: FleetRolloutLean,
	message: string
) {
	log.warn(message, { rolloutId: rollout._id.toString() });
	const first = rollout.batches[0]?.serverIds[0];
	if (first) {
		await logActivity({
			message,
			metadata: { rolloutId: rollout._id.toString() },
			serverId: first,
			type: "fleet.rollout_halted",
		});
	}
}
