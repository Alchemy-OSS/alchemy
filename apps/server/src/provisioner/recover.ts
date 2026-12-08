import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { STARTS_PAUSED_MESSAGE } from "@alchemy/shared/starts-paused";

import { createLogger, errorMessage } from "../lib/logger";
import { generateAgentToken, hashToken } from "../lib/tokens";
import type { ServerStore } from "../services/server-store";
import type { DriverServer, ProvisionDriver } from "./drivers/types";
import { startsGame } from "./lifecycle";
import type { JobQueue } from "./queue";
import { vmLifetimeFields } from "./vm-lifetime";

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
	driver: Pick<ProvisionDriver, "halt" | "recover">;
	queue: Pick<JobQueue, "enqueue" | "hasPendingJob" | "startsPaused">;
	store: Pick<ServerStore, "update">;
}

/**
 * Re-attach driver-managed processes (local driver) after an API restart:
 * every server that should be running and has no pending job gets its
 * agent respawned with a fresh token.
 *
 * Starts paused: respawning an agent starts its game, so nothing is
 * respawned and a process left by the previous API process is stopped
 * (`ProvisionDriver.halt`). Each such server is recorded as what it now
 * is, hibernated (no process, data kept, not metered as running), with the
 * pause text as its status message and its `desiredState` left at
 * "running"; a wake job is queued for it, which the queue holds until the
 * switch is off. So the servers come back by themselves at the first boot
 * without the switch. Returns how many servers were respawned or kept down.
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
			await keepDown(deps, server);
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

/**
 * Stop what is left of a server the pause keeps down, record it as
 * hibernated (with the usage round-up of its ended lifetime, as a
 * hibernate job does) and queue the wake that brings it back.
 */
async function keepDown(
	deps: RecoverDeps,
	server: DriverServer
): Promise<void> {
	const serverId = server._id.toString();
	await deps.driver.halt?.(server).catch((error: unknown) =>
		log.warn("starts paused: could not stop a leftover local agent", {
			error: errorMessage(error),
			serverId,
		})
	);
	const ended = vmLifetimeFields(
		{ action: "hibernate", scope: null, startedAt: null },
		server
	);
	const kept = await deps.store.update(
		serverId,
		{
			$set: {
				...ended.set,
				agentConnected: false,
				agentTokenHashNext: null,
				powerState: null,
				status: "hibernated",
				statusMessage: STARTS_PAUSED_MESSAGE,
				wakeRequest: null,
			},
			...(ended.roundUp
				? { $push: { "billing.vmRoundUps": ended.roundUp } }
				: {}),
		},
		{ desiredState: "running", status: { $in: SHOULD_BE_UP } }
	);
	if (kept) {
		await deps.queue.enqueue(serverId, "wake", {
			context: { reason: STARTS_PAUSED_BOOT_REASON },
		});
	}
}

/**
 * Starts paused, at boot: every server with a start job queued before the
 * switch came on gets the pause text as its status message (jobs queued
 * from now on get it from the queue), so its owner sees why it waits.
 * Returns how many servers were told.
 */
export async function announceHeldStarts(
	deps: Pick<RecoverDeps, "queue" | "store">
): Promise<number> {
	if (!deps.queue.startsPaused) {
		return 0;
	}
	const queued = await ProvisionJob.find({ status: "queued" })
		.select({ action: 1, scope: 1, serverId: 1 })
		.lean()
		.exec();
	const held = new Set(
		queued.filter(startsGame).map((job) => job.serverId.toString())
	);
	for (const serverId of held) {
		await deps.store.update(
			serverId,
			{ $set: { statusMessage: STARTS_PAUSED_MESSAGE } },
			{ status: { $nin: ["deleted", "deleting"] } }
		);
	}
	return held.size;
}
