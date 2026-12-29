import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	type GameServerPlanStorage,
	NO_SERVER_PLAN_STORAGE,
} from "@alchemy/db/models/game-server-plan-storage";
import type { QueryFilter } from "mongoose";

/** What a write relies on: it changes nothing when one of these moved. */
export type PlanStorageCondition = Partial<
	Pick<GameServerPlanStorage, "gb" | "lapsedAt" | "subscriptionId">
>;

/** Where a server's extra storage is kept (MongoDB; a fake in tests). */
export interface PlanStorageStore {
	get: (serverId: string) => Promise<GameServerPlanStorage>;
	/** Whether the write was made (`when` still held). */
	patch: (
		serverId: string,
		patch: Partial<GameServerPlanStorage>,
		when?: PlanStorageCondition
	) => Promise<boolean>;
}

/** The extra storage of a server record (absent: none). */
export function readPlanStorage(
	value: Partial<GameServerPlanStorage> | null | undefined
): GameServerPlanStorage {
	const none = NO_SERVER_PLAN_STORAGE;
	// Field by field: the value may be a Mongoose subdocument.
	return {
		checkoutId: value?.checkoutId ?? none.checkoutId,
		diskGb: value?.diskGb ?? none.diskGb,
		gb: value?.gb ?? none.gb,
		lapsedAt: value?.lapsedAt ?? none.lapsedAt,
		pendingGb: value?.pendingGb ?? none.pendingGb,
		periodEnd: value?.periodEnd ?? none.periodEnd,
		stoppedAt: value?.stoppedAt ?? none.stoppedAt,
		subscriptionId: value?.subscriptionId ?? none.subscriptionId,
	};
}

export class MongoPlanStorageStore implements PlanStorageStore {
	async get(serverId: string): Promise<GameServerPlanStorage> {
		const row = await GameServer.findById(serverId)
			.select({ planStorage: 1 })
			.lean<{ planStorage?: Partial<GameServerPlanStorage> | null }>()
			.exec();
		return readPlanStorage(row?.planStorage);
	}

	async patch(
		serverId: string,
		patch: Partial<GameServerPlanStorage>,
		when: PlanStorageCondition = {}
	): Promise<boolean> {
		const set = Object.fromEntries(
			Object.entries(patch).map(([key, value]) => [`planStorage.${key}`, value])
		);
		const held = Object.fromEntries(
			Object.entries(when).map(([key, value]) => [
				`planStorage.${key}`,
				// A field that was never written counts as 0 or null.
				value === 0 ? { $in: [0, null] } : value,
			])
		);
		const result = await GameServer.updateOne(
			{ ...held, _id: serverId } as QueryFilter<GameServerFields>,
			{ $set: set }
		).exec();
		return result.matchedCount === 1;
	}
}
