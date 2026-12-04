import type { FleetRolloutLean } from "@alchemy/db/models/fleet-rollout.model";
import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import {
	FleetRedeployInputSchema,
	type FleetRolloutDto,
} from "@alchemy/shared/fleet";
import type { Types } from "mongoose";

export type ServerLean = GameServerFields & { _id: Types.ObjectId };

export const iso = (date: Date | null | undefined): string | null =>
	date ? new Date(date).toISOString() : null;

export function isOutdated(
	server: Pick<ServerLean, "agent">,
	current: string | null
): boolean {
	return current !== null && (server.agent?.buildId ?? null) !== current;
}

export function toRolloutDto(rollout: FleetRolloutLean): FleetRolloutDto {
	return {
		batches: rollout.batches.map((batch) => ({
			failed: batch.failed,
			index: batch.index,
			runAfter: iso(batch.runAfter),
			servers: batch.serverIds.length,
			status: batch.status,
			succeeded: batch.succeeded,
		})),
		createdAt: iso(rollout.createdAt) ?? new Date(0).toISOString(),
		createdBy: rollout.createdBy,
		haltedReason: rollout.haltedReason ?? null,
		id: rollout._id.toString(),
		input: FleetRedeployInputSchema.parse(rollout.input),
		status: rollout.status,
		targetBuildId: rollout.targetBuildId,
		total: rollout.batches.reduce(
			(sum, batch) => sum + batch.serverIds.length,
			0
		),
		updatedAt: iso(rollout.updatedAt) ?? new Date(0).toISOString(),
	};
}
