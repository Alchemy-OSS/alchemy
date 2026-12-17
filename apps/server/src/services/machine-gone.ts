import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";
import type { QueryFilter } from "mongoose";

import { createLogger, errorMessage } from "../lib/logger";
import type { ProvisionDriver } from "../provisioner/drivers/types";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";

const log = createLogger("machine-gone");

export const MACHINE_GONE_INTERVAL_MS = 10 * 60_000;
/** An agent gone for less than this may only be rebooting. */
export const MACHINE_GONE_AFTER_MS = 10 * 60_000;

export const MACHINE_GONE_MESSAGE =
	"This server's machine was deleted outside Alchemy. Remove the server from your list.";

/** Settled statuses of a server that has a machine, running or asleep. */
const HAS_MACHINE: ServerStatus[] = [
	"active",
	"error",
	"hibernated",
	"suspended",
	"unreachable",
];

export interface MachineGoneDeps extends Pick<AppDeps, "bus" | "store"> {
	driver: Pick<ProvisionDriver, "machineExists">;
	queue: Pick<AppDeps["queue"], "hasPendingJob">;
}

/**
 * Asks the clouds about the machine of every server whose agent is away. A
 * record whose machine was deleted outside Alchemy is marked
 * (`machineGoneAt`): it shows no address, leaves the public pages and can
 * be removed. The mark goes when the machine is found again or its agent
 * connects. A cloud that gives no answer changes nothing.
 */
export async function checkMachines(
	deps: MachineGoneDeps,
	now = new Date()
): Promise<{ found: number; gone: number }> {
	const result = { found: 0, gone: 0 };
	if (!deps.driver.machineExists) {
		return result;
	}
	// Never an adopted machine: no cloud of Alchemy's knows it.
	const away: Record<string, unknown> = {
		adopted: null,
		agentConnected: { $ne: true },
		ipv4: { $ne: null },
		lastSeenAt: { $lte: new Date(now.getTime() - MACHINE_GONE_AFTER_MS) },
		status: { $in: HAS_MACHINE },
	};
	const servers = await GameServer.find(
		away as QueryFilter<GameServerFields>
	).exec();
	for (const server of servers) {
		try {
			const change = await checkMachine(deps, server, now);
			if (change) {
				result[change] += 1;
			}
		} catch (error) {
			log.warn("machine check failed", {
				error: errorMessage(error),
				serverId: server._id.toString(),
			});
		}
	}
	return result;
}

async function checkMachine(
	deps: MachineGoneDeps,
	server: GameServerDoc,
	now: Date
): Promise<"found" | "gone" | null> {
	const serverId = server._id.toString();
	if (await deps.queue.hasPendingJob(serverId)) {
		return null;
	}
	const exists = await deps.driver.machineExists?.(server);
	if (exists === null || exists === undefined) {
		return null;
	}
	if (exists === !server.machineGoneAt) {
		return null;
	}
	const updated = await deps.store.update(
		serverId,
		{ $set: exists ? foundFields(server) : goneFields(server, now) },
		// A job or an agent that came in between knows better.
		{ agentConnected: { $ne: true }, status: server.status }
	);
	if (!updated) {
		return null;
	}
	deps.bus.publishPublicStatusChange([server.subdomain]);
	log.warn(exists ? "machine found again" : "machine deleted outside Alchemy", {
		serverId,
	});
	await logActivity({
		message: exists
			? "The server's machine was found again"
			: "The server's machine was deleted outside Alchemy",
		serverId,
		type: exists ? "server.machine_found" : "server.machine_gone",
	});
	return exists ? "found" : "gone";
}

/** A suspended server stays suspended: that is why it is off. */
const goneFields = (server: GameServerDoc, now: Date) => ({
	machineGoneAt: now,
	powerState: null,
	...(server.status === "suspended"
		? {}
		: { status: "error" as const, statusMessage: MACHINE_GONE_MESSAGE }),
});

const foundFields = (server: GameServerDoc) => ({
	machineGoneAt: null,
	...(server.status === "error"
		? {
				status:
					server.desiredState === "running"
						? ("unreachable" as const)
						: ("hibernated" as const),
				statusMessage: null,
			}
		: {}),
});

/** Runs {@link checkMachines} every {@link MACHINE_GONE_INTERVAL_MS}. */
export function startMachineChecks(deps: MachineGoneDeps): () => void {
	let running = false;
	const tick = async () => {
		if (running) {
			return;
		}
		running = true;
		try {
			await checkMachines(deps);
		} catch (error) {
			log.error("machine checks failed", { error: errorMessage(error) });
		} finally {
			running = false;
		}
	};
	const timer = setInterval(tick, MACHINE_GONE_INTERVAL_MS);
	timer.unref?.();
	tick().catch(() => undefined);
	return () => clearInterval(timer);
}
