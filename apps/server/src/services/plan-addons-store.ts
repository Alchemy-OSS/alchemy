import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	type GameServerPlanAddons,
	NO_SERVER_PLAN_ADDONS,
} from "@alchemy/db/models/game-server-plan-addons";

/** An extra server of a main server, as the panel lists it. */
export interface ExtraServerRow {
	id: string;
	name: string;
	status: string;
}

/** Where a server's plan add-ons are kept (MongoDB; fakes in tests). */
export interface PlanAddonsStore {
	/** The live extra servers of a main server. */
	extraServers: (serverId: string) => Promise<ExtraServerRow[]>;
	get: (serverId: string) => Promise<GameServerPlanAddons>;
	patch: (
		serverId: string,
		patch: Partial<GameServerPlanAddons>
	) => Promise<void>;
}

/**
 * The lease every change of a server's plan add-ons runs under: the owner's
 * change, the payment events and a plan change never cross.
 */
export function planAddonsLockName(serverId: string): string {
	return `plan-addons:${serverId}`;
}

/** The plan add-ons of a server record (absent: none). */
export function readPlanAddons(
	value: Partial<GameServerPlanAddons> | null | undefined
): GameServerPlanAddons {
	return { ...NO_SERVER_PLAN_ADDONS, ...(value ?? {}) };
}

export class MongoPlanAddonsStore implements PlanAddonsStore {
	async get(serverId: string): Promise<GameServerPlanAddons> {
		const row = await GameServer.findById(serverId)
			.select({ planAddons: 1 })
			.lean<{ planAddons?: Partial<GameServerPlanAddons> | null }>()
			.exec();
		return readPlanAddons(row?.planAddons);
	}

	async patch(
		serverId: string,
		patch: Partial<GameServerPlanAddons>
	): Promise<void> {
		const set = Object.fromEntries(
			Object.entries(patch).map(([key, value]) => [`planAddons.${key}`, value])
		);
		await GameServer.updateOne({ _id: serverId }, { $set: set }).exec();
	}

	async extraServers(serverId: string): Promise<ExtraServerRow[]> {
		const rows = await GameServer.find({
			extraServerOf: serverId,
			status: { $ne: "deleted" },
		})
			.select({ name: 1, status: 1 })
			.sort({ createdAt: 1 })
			.lean<
				{ _id: { toString: () => string }; name: string; status: string }[]
			>()
			.exec();
		return rows.map((row) => ({
			id: row._id.toString(),
			name: row.name,
			status: row.status,
		}));
	}
}
