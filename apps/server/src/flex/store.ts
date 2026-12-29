import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameServerFlex } from "@alchemy/db/models/game-server-flex";

import type { ServerStore } from "../services/server-store";

/** A Flex server as its billing sees it. */
export interface FlexRecord {
	desiredState: string;
	flex: GameServerFlex;
	gameId: string;
	id: string;
	name: string;
	status: string;
	userId: string;
}

/** The fields of `billing.flex` that change outside the hour ledger. */
export type FlexFlags = Partial<
	Pick<GameServerFlex, "lowCreditWarnedAt" | "wakeHostnames">
>;

/** Where the Flex ledgers live (MongoDB; tests keep them in memory). */
export interface FlexStore {
	/** Sets flags of the ledger (never its hours). */
	flag: (serverId: string, flags: FlexFlags) => Promise<void>;
	get: (serverId: string) => Promise<FlexRecord | null>;
	/**
	 * Flex servers whose hours run: a machine is up or being started for
	 * them, and nobody asked them to sleep. Never an adopted server: its
	 * hours are its operator's.
	 */
	running: () => Promise<FlexRecord[]>;
	/**
	 * Replaces the ledger if it is still `expected` (same paid time, hours,
	 * month and pending charge). False: another writer changed it first.
	 */
	swap: (
		serverId: string,
		expected: GameServerFlex,
		next: GameServerFlex
	) => Promise<boolean>;
	/** Flex servers that are not running with an hour still being charged. */
	unsettled: () => Promise<FlexRecord[]>;
}

/** Statuses of a server whose machine is up or being started. */
export const FLEX_RUNNING_STATUSES = [
	"queued",
	"provisioning",
	"installing",
	"active",
	"waking",
	"unreachable",
] as const;

/** The record of a server with a ledger; null for any other server. */
export function flexRecordOf(
	server: Pick<
		GameServerDoc,
		"_id" | "billing" | "desiredState" | "gameId" | "name" | "status" | "userId"
	>
): FlexRecord | null {
	const flex = server.billing?.flex ?? null;
	if (!flex) {
		return null;
	}
	return {
		desiredState: server.desiredState,
		flex,
		gameId: server.gameId,
		id: server._id.toString(),
		name: server.name,
		status: server.status,
		userId: server.userId,
	};
}

/** Filter of a ledger that is still `expected`. */
function sameLedger(expected: GameServerFlex): Record<string, unknown> {
	return {
		"billing.flex.hours": expected.hours,
		"billing.flex.month": expected.month,
		"billing.flex.paidUntil": expected.paidUntil,
		"billing.flex.pending.id": expected.pending?.id ?? null,
	};
}

/** The ledgers on `GameServer.billing.flex`; writes publish the server. */
export class MongoFlexStore implements FlexStore {
	private readonly store: Pick<ServerStore, "findById" | "update">;

	constructor(store: Pick<ServerStore, "findById" | "update">) {
		this.store = store;
	}

	async get(serverId: string): Promise<FlexRecord | null> {
		const server = await this.store.findById(serverId);
		return server ? flexRecordOf(server) : null;
	}

	async flag(serverId: string, flags: FlexFlags): Promise<void> {
		const set = Object.fromEntries(
			Object.entries(flags).map(([key, value]) => [
				`billing.flex.${key}`,
				value,
			])
		);
		await this.store.update(serverId, { $set: set }, {
			"billing.flex": { $ne: null },
		} as never);
	}

	async running(): Promise<FlexRecord[]> {
		const servers = await GameServer.find({
			adopted: null,
			"billing.flex": { $ne: null },
			desiredState: "running",
			status: { $in: [...FLEX_RUNNING_STATUSES] },
		}).exec();
		return servers.flatMap((server) => flexRecordOf(server) ?? []);
	}

	async unsettled(): Promise<FlexRecord[]> {
		const servers = await GameServer.find({
			$nor: [
				{
					desiredState: "running",
					status: { $in: [...FLEX_RUNNING_STATUSES] },
				},
			],
			"billing.flex.pending": { $ne: null },
		}).exec();
		return servers.flatMap((server) => flexRecordOf(server) ?? []);
	}

	async swap(
		serverId: string,
		expected: GameServerFlex,
		next: GameServerFlex
	): Promise<boolean> {
		const updated = await this.store.update(
			serverId,
			{ $set: { "billing.flex": next } },
			sameLedger(expected) as never
		);
		return updated !== null;
	}
}
