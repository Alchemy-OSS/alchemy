import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";
import type { QueryFilter } from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import type { AzureVms } from "../nodes/azure-vm";
import { regularCapacity } from "../provisioner/drivers/azure-value";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import type { ValueCapacity } from "./value-capacity";

const log = createLogger("value-evictions");

/** How often the VMs of Value servers on Spot are looked at. */
export const VALUE_EVICTION_INTERVAL_MS = 2 * 60_000;

/** Statuses of a server whose VM should be running. */
const SHOULD_RUN: ServerStatus[] = ["active", "unreachable"];

export interface ValueEvictionDeps {
	queue: Pick<AppDeps["queue"], "enqueue" | "hasPendingJob">;
	valueCapacity: Pick<ValueCapacity, "record">;
	vms: Pick<AzureVms, "powerState">;
}

/**
 * Issue #99: Azure takes Spot capacity back by deallocating the VM (an
 * eviction). Every Value server on Spot that should be running and has no
 * job in flight has its VM's power state read; a deallocated one was
 * evicted. Its region and size are paused for new Value servers
 * (`VALUE_PAUSE_MS.eviction`), its record moves to the offer's regular
 * size, and a redeploy is queued: the driver moves the VM to regular
 * capacity, data and address kept (./provisioner/drivers/azure-value.ts).
 * The customer keeps the Value price.
 */
export async function checkValueEvictions(
	deps: ValueEvictionDeps,
	now = new Date()
): Promise<{ evicted: number }> {
	const onSpot: Record<string, unknown> = {
		adopted: null,
		capacityTier: "value",
		desiredState: "running",
		status: { $in: SHOULD_RUN },
		"valueCapacity.source": "azure-spot",
	};
	const servers = await GameServer.find(
		onSpot as QueryFilter<GameServerFields>
	).exec();
	let evicted = 0;
	for (const server of servers) {
		try {
			if (await checkServer(deps, server, now)) {
				evicted += 1;
			}
		} catch (error) {
			log.warn("eviction check failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
			});
		}
	}
	return { evicted };
}

async function checkServer(
	deps: ValueEvictionDeps,
	server: GameServerDoc,
	now: Date
): Promise<boolean> {
	const serverId = server._id.toString();
	if (await deps.queue.hasPendingJob(serverId)) {
		return false;
	}
	const state = await deps.vms.powerState({
		id: serverId,
		kind: "game_server",
	});
	if (state !== "deallocated") {
		return false;
	}
	const spot = server.valueCapacity;
	const updated = await GameServer.updateOne(
		// A job or a check that came in between knows better.
		{ _id: server._id, "valueCapacity.source": "azure-spot" },
		{ $set: { valueCapacity: regularCapacity(server, "eviction", now) } }
	).exec();
	if (updated.modifiedCount === 0) {
		return false;
	}
	log.warn("Value server evicted from Spot", { serverId });
	if (spot) {
		await deps.valueCapacity
			.record(server.location, spot.size, "eviction")
			.catch((error) =>
				log.warn("eviction not recorded", { error: errorMessage(error) })
			);
	}
	await deps.queue.enqueue(serverId, "redeploy");
	await logActivity({
		message:
			"Azure took the spare capacity back; the server is moving to standard capacity at the same price",
		serverId,
		type: "server.value_moved",
	});
	return true;
}

/** Runs {@link checkValueEvictions} every {@link VALUE_EVICTION_INTERVAL_MS}. */
export function startValueEvictionChecks(deps: ValueEvictionDeps): () => void {
	let running = false;
	const tick = async () => {
		if (running) {
			return;
		}
		running = true;
		try {
			await checkValueEvictions(deps);
		} catch (error) {
			log.error("eviction checks failed", { error: errorMessage(error) });
		} finally {
			running = false;
		}
	};
	const timer = setInterval(tick, VALUE_EVICTION_INTERVAL_MS);
	timer.unref?.();
	tick().catch(() => undefined);
	return () => clearInterval(timer);
}
