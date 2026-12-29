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
	driver: Pick<ProvisionDriver, "halt" | "ownsProcess" | "recover">;
	queue: Pick<JobQueue, "enqueue" | "hasPendingJob" | "startsPaused">;
	store: Pick<ServerStore, "update">;
}

/**
 * Re-attach driver-managed processes (local driver) after an API restart:
 * every server that should be running and has no pending job gets its
 * agent respawned with a fresh token. A server on a machine of its own
 * (complimentary, paid host: `ProvisionDriver.ownsProcess`) kept running
 * while the API was away and is left alone, paused or not: its agent
 * connects again by itself, with the token it has.
 *
 * Starts paused: respawning an agent starts its game, so nothing is
 * respawned and a process left by the previous API process is stopped
 * (`ProvisionDriver.halt`). Each such server gets a new agent token that
 * nobody holds (a leftover agent can never connect again) and is recorded
 * as what it now is, hibernated (no process, data kept, not metered as
 * running), with the pause text as its status message and its
 * `desiredState` left at "running". A server whose process could not be
 * stopped is recorded as "error" with {@link HALT_FAILED_MESSAGE} instead
 * (still metered) and logged as an error for the operator. Either way a
 * wake job is queued, which the queue holds until the switch is off (it
 * stops what is left before it starts), so the servers come back by
 * themselves at the first boot without the switch. Returns how many
 * servers were respawned or kept down.
 */
export async function recoverDriverServers(deps: RecoverDeps): Promise<number> {
	const { driver, queue } = deps;
	if (!driver.recover) {
		return 0;
	}
	// Never an adopted server: its agent and token are not the driver's.
	const servers = await GameServer.find({
		adopted: null,
		desiredState: "running",
		status: { $in: SHOULD_BE_UP },
	}).exec();
	const eligible: DriverServer[] = [];
	for (const doc of servers) {
		const server = doc.toObject() as DriverServer;
		if (driver.ownsProcess?.(server) === false) {
			continue;
		}
		if (!(await queue.hasPendingJob(server._id.toString()))) {
			eligible.push(server);
		}
	}
	if (queue.startsPaused) {
		let failed = 0;
		for (const server of eligible) {
			failed += (await keepDown(deps, server)) ? 0 : 1;
		}
		log.info("starts paused: local agents not respawned", {
			count: eligible.length,
			failed,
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

/** Status message of a server whose leftover process the pause could not stop. */
export const HALT_FAILED_MESSAGE = `${STARTS_PAUSED_MESSAGE}. This server's previous process could not be stopped.`;

/** Stop what is left of a server; false (logged as an error) when that failed. */
async function halted(
	driver: RecoverDeps["driver"],
	server: DriverServer
): Promise<boolean> {
	try {
		await driver.halt?.(server);
		return true;
	} catch (error) {
		log.error("starts paused: a leftover local agent could not be stopped", {
			error: errorMessage(error),
			serverId: server._id.toString(),
		});
		return false;
	}
}

/**
 * Stop what is left of a server the pause keeps down, take its agent
 * token away, record it as hibernated (with the usage round-up of its
 * ended lifetime, as a hibernate job does) or, when it could not be
 * stopped, as "error", and queue the wake that brings it back. Returns
 * whether the stop succeeded.
 */
async function keepDown(
	deps: RecoverDeps,
	server: DriverServer
): Promise<boolean> {
	const serverId = server._id.toString();
	const stopped = await halted(deps.driver, server);
	const ended = stopped
		? vmLifetimeFields(
				{ action: "hibernate", scope: null, startedAt: null },
				server
			)
		: { roundUp: null, set: {} };
	const kept = await deps.store.update(
		serverId,
		{
			$set: {
				...ended.set,
				agentConnected: false,
				// A token nobody holds: a leftover agent cannot connect again.
				agentTokenHash: hashToken(generateAgentToken()),
				agentTokenHashNext: null,
				powerState: null,
				status: stopped ? "hibernated" : "error",
				statusMessage: stopped ? STARTS_PAUSED_MESSAGE : HALT_FAILED_MESSAGE,
				wakeRequest: null,
			},
			...(ended.roundUp
				? { $push: { "billing.vmRoundUps": ended.roundUp } }
				: {}),
		},
		{ desiredState: "running", status: { $in: SHOULD_BE_UP } }
	);
	if (!kept) {
		return stopped;
	}
	await deps.queue.enqueue(serverId, "wake", {
		context: { reason: STARTS_PAUSED_BOOT_REASON },
	});
	if (!stopped) {
		// The held wake wrote the plain pause text; this one says more.
		await deps.store.update(
			serverId,
			{ $set: { statusMessage: HALT_FAILED_MESSAGE } },
			{ status: "error" }
		);
	}
	return stopped;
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
