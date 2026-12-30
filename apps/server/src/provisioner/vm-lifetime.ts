import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import type { VmRoundUp } from "@alchemy/db/models/game-server-billing";
import type { ProvisionJobDoc } from "@alchemy/db/models/provision-job.model";

import { PLAN_CHANGE_REASON } from "../services/plan-change";
import { startsVm } from "./lifecycle";
import { IDLE_HIBERNATE_REASON } from "./queue";

/**
 * v5 H3/B3: VM lifetime fields after a successful job. A VM-starting job
 * records `vmCreatedAt` (the job's start) when no VM was recorded; a job
 * that removes the VM (hibernate, destroy) clears it, the capacity
 * fallback type and wait, and queues the whole-hour round-up of the
 * ended lifetime for the usage meter (usage billing only).
 */
export function vmLifetimeFields(
	job: Pick<ProvisionJobDoc, "action" | "scope" | "startedAt"> &
		Partial<Pick<ProvisionJobDoc, "context" | "createdAt">>,
	server:
		| (Pick<
				GameServerFields,
				"billing" | "planId" | "userId" | "vmCreatedAt"
		  > & { _id: { toString: () => string } })
		| null,
	now = new Date()
): { roundUp: VmRoundUp | null; set: Record<string, unknown> } {
	if (!server || job.scope === "network") {
		return { roundUp: null, set: {} };
	}
	if (startsVm(job.action)) {
		return {
			roundUp: null,
			set: {
				vmCreatedAt: server.vmCreatedAt ?? job.startedAt ?? now,
				...(job.action === "wake" ? { wakeCapacity: null } : {}),
			},
		};
	}
	const set = {
		serverTypeOverride: null,
		vmCreatedAt: null,
		wakeCapacity: null,
	};
	const createdAt = server.vmCreatedAt ? new Date(server.vmCreatedAt) : null;
	if (!createdAt || server.billing?.mode !== "usage") {
		return { roundUp: null, set };
	}
	const context = job.context ?? null;
	// A plan change already wrote the target to `planId`: the VM that ended
	// ran the plan it came from.
	const from =
		context?.reason === PLAN_CHANGE_REASON && typeof context.from === "string"
			? context.from
			: null;
	return {
		roundUp: {
			createdAt,
			endedAt: roundUpEnd(job, createdAt, now),
			id: `${server._id.toString()}:vm:${createdAt.getTime()}`,
			planId: from ?? server.planId,
			userId: server.userId,
		},
		set,
	};
}

const HOUR_MS = 60 * 60_000;

/**
 * v5 H3: when the ended VM's lifetime stops for its whole-hour round-up.
 * An idle auto-hibernate is billed up to the end of the started hour in
 * which it was decided (enqueued just before the hour ends), so the time
 * the hibernate job takes cannot push the bill into another hour. #241: a
 * delete is billed up to the delete (`meterBeforeDelete`), so the time the
 * destroy job waits and takes does not start another hour either. Other
 * jobs end at `now`.
 */
function roundUpEnd(
	job: Pick<ProvisionJobDoc, "action"> &
		Partial<Pick<ProvisionJobDoc, "context" | "createdAt">>,
	createdAt: Date,
	now: Date
): Date {
	if (!job.createdAt) {
		return now;
	}
	const decidedAfter = Math.max(
		0,
		new Date(job.createdAt).getTime() - createdAt.getTime()
	);
	if (job.action === "destroy") {
		return new Date(
			Math.min(now.getTime(), createdAt.getTime() + decidedAfter)
		);
	}
	if (job.context?.reason !== IDLE_HIBERNATE_REASON) {
		return now;
	}
	const hours = Math.max(1, Math.ceil(decidedAfter / HOUR_MS));
	const hourEnd = createdAt.getTime() + hours * HOUR_MS;
	return new Date(Math.min(now.getTime(), hourEnd));
}
