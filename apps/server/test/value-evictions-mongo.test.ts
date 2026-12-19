import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";

import type { AzurePowerState } from "../src/nodes/azure-vm";
import type { ValueEventKind } from "../src/services/value-capacity";
import {
	checkValueEvictions,
	type ValueEvictionDeps,
} from "../src/services/value-evictions";
import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * Issue #99: Azure evicts a Spot VM by deallocating it. The sweep finds
 * Value servers on Spot that should be running and whose VM is
 * deallocated, moves their record to regular capacity (same price),
 * records the eviction so Value pauses there, and queues the redeploy that
 * moves the VM.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ActivityLog],
});

const NOW = new Date("2026-12-19T12:00:00Z");

const valueServer = (userId: string, fields: Record<string, unknown> = {}) =>
	createGameServer(userId, {
		capacityTier: "value",
		location: "southeastasia",
		planId: "spark",
		status: "active",
		valueCapacity: {
			evictedAt: null,
			evictions: 0,
			size: "Standard_D2als_v6",
			source: "azure-spot",
		},
		...fields,
	});

const world = (
	states: Record<string, AzurePowerState | null>,
	pending: string[] = []
) => {
	const enqueued: string[] = [];
	const recorded: [string, string, ValueEventKind][] = [];
	const read: string[] = [];
	const deps: ValueEvictionDeps = {
		queue: {
			enqueue: (serverId: string, action: string) => {
				enqueued.push(`${serverId}:${action}`);
				return Promise.resolve({} as never);
			},
			hasPendingJob: (serverId: string) =>
				Promise.resolve(pending.includes(serverId)),
		} as unknown as ValueEvictionDeps["queue"],
		valueCapacity: {
			record: (region, size, kind) => {
				recorded.push([region, size, kind]);
				return Promise.resolve();
			},
		},
		vms: {
			powerState: (spec) => {
				read.push(spec.id);
				return Promise.resolve(states[spec.id] ?? "running");
			},
		},
	};
	return {
		check: () => checkValueEvictions(deps, NOW),
		enqueued,
		read,
		recorded,
	};
};

const reload = async (server: GameServerDoc) =>
	(await GameServer.findById(server._id).lean().exec()) as GameServerDoc;

describe("Value evictions (issue #99)", () => {
	itMongo(
		"a deallocated Spot VM: record moved to regular, eviction recorded, redeploy queued",
		async () => {
			const owner = await createUser("owner");
			const server = await valueServer(owner.id);
			const id = server._id.toString();
			const t = world({ [id]: "deallocated" });
			expect(await t.check()).toEqual({ evicted: 1 });
			expect((await reload(server)).valueCapacity).toEqual({
				evictedAt: NOW,
				evictions: 1,
				size: "Standard_B2als_v2",
				source: "azure-regular",
			});
			expect((await reload(server)).capacityTier).toBe("value");
			expect(t.recorded).toEqual([
				["southeastasia", "Standard_D2als_v6", "eviction"],
			]);
			expect(t.enqueued).toEqual([`${id}:redeploy`]);
			const activity = await ActivityLog.findOne({ serverId: id }).lean();
			expect(activity?.type).toBe("server.value_moved");
			// A second sweep finds nothing: the server is no longer on Spot.
			expect(await t.check()).toEqual({ evicted: 0 });
			expect(t.enqueued).toHaveLength(1);
		}
	);

	itMongo("a running Spot VM is left alone", async () => {
		const owner = await createUser("owner");
		const server = await valueServer(owner.id);
		const t = world({});
		expect(await t.check()).toEqual({ evicted: 0 });
		expect((await reload(server)).valueCapacity?.source).toBe("azure-spot");
		expect(t.enqueued).toEqual([]);
		expect(t.recorded).toEqual([]);
	});

	itMongo(
		"not looked at: a server with a job in flight, asleep, on regular capacity, or not Value",
		async () => {
			const owner = await createUser("owner");
			const busy = await valueServer(owner.id);
			const asleep = await valueServer(owner.id, {
				desiredState: "hibernated",
				status: "hibernated",
			});
			const regular = await valueServer(owner.id, {
				valueCapacity: {
					evictedAt: null,
					evictions: 0,
					size: "Standard_B2als_v2",
					source: "azure-regular",
				},
			});
			const performance = await createGameServer(owner.id, {
				location: "southeastasia",
				planId: "spark",
			});
			const ids = [busy, asleep, regular, performance].map((server) =>
				server._id.toString()
			);
			const t = world(
				Object.fromEntries(ids.map((id) => [id, "deallocated"])),
				[busy._id.toString()]
			);
			expect(await t.check()).toEqual({ evicted: 0 });
			expect(t.read).toEqual([]);
			expect(t.enqueued).toEqual([]);
			expect((await reload(busy)).valueCapacity?.source).toBe("azure-spot");
		}
	);
});
