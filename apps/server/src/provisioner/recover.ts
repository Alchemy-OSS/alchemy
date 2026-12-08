import { GameServer } from "@alchemy/db/models/game-server.model";
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";

import { createLogger } from "../lib/logger";
import { generateAgentToken, hashToken } from "../lib/tokens";
import type { ServerStore } from "../services/server-store";
import type { DriverServer, ProvisionDriver } from "./drivers/types";
import type { JobQueue } from "./queue";

const log = createLogger("provisioner");

/** `context.reason` of the wake queued for a server kept down at boot. */
export const STARTS_PAUSED_BOOT_REASON = "starts_paused_boot";

/** Statuses of a server whose driver-managed process should be up. */
const SHOULD_BE_UP = [
	"active",
	"installing",
	"unreachable",
	"provisioning",
	"waking",
] as const;

export interface RecoverDeps {
	driver: Pick<ProvisionDriver, "recover">;
	queue: Pick<JobQueue, "enqueue" | "hasPendingJob" | "startsPaused">;
	store: Pick<ServerStore, "update">;
}

/**
 * Re-attach driver-managed processes (local driver) after an API restart:
 * every server that should be running and has no pending job gets its
 * agent respawned with a fresh token.
 *
 * Starts paused: respawning an agent starts its game, so nothing is
 * respawned. Each such server is recorded as what it now is, hibernated
 * (no process, data kept, not metered as running), with the pause text as
 * its status message and its `desiredState` left at "running"; a wake job
 * is queued for it, which the queue holds until the switch is off. So the
 * servers come back by themselves at the first boot without the switch.
 * Returns how many servers were respawned or kept down.
 */
export async function recoverDriverServers(deps: RecoverDeps): Promise<number> {
	const { driver, queue } = deps;
	if (!driver.recover) {
		return 0;
	}
	const servers = await GameServer.find({
		desiredState: "running",
		status: { $in: SHOULD_BE_UP },
	}).exec();
	const eligible: DriverServer[] = [];
	for (const server of servers) {
		if (!(await queue.hasPendingJob(server._id.toString()))) {
			eligible.push(server.toObject() as DriverServer);
		}
	}
	if (queue.startsPaused) {
		for (const server of eligible) {
			await keepDown(deps, server._id.toString());
		}
		log.info("starts paused: local agents not respawned", {
			count: eligible.length,
		});
		return eligible.length;
	}
	await driver.recover(eligible, async (server) => {
		const token = generateAgentToken();
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { agentTokenHash: hashToken(token), agentTokenHashNext: null } }
		).exec();
		return token;
	});
	return eligible.length;
}

/** Record a server the pause keeps down and queue the wake that brings it back. */
async function keepDown(deps: RecoverDeps, serverId: string): Promise<void> {
	const kept = await deps.store.update(
		serverId,
		{
			$set: {
				agentConnected: false,
				agentTokenHashNext: null,
				powerState: null,
				status: "hibernated",
				statusMessage: STARTS_PAUSED_MESSAGE,
				vmCreatedAt: null,
				wakeCapacity: null,
				wakeRequest: null,
			},
		},
		{ desiredState: "running", status: { $in: SHOULD_BE_UP } }
	);
	if (kept) {
		await deps.queue.enqueue(serverId, "wake", {
			context: { reason: STARTS_PAUSED_BOOT_REASON },
		});
	}
}
