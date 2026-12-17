import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { STATIC_IP_RESTART_MESSAGE } from "@alchemy/shared/api";

import { assertNotAdopted } from "../lib/adopted";
import { createLogger } from "../lib/logger";
import { hibernatedForStack } from "../provisioner/drivers/types";
import type { AppDeps } from "../types";

const log = createLogger("network");

/** Statuses without a stack to reconcile (the next deploy reads the settings). */
const NO_STACK = new Set(["pending_payment", "deleting", "deleted"]);

/**
 * Starts paused: whether a network redeploy of this server could bring a
 * VM up. Its stack declares the VM running unless the server is asleep
 * ({@link hibernatedForStack}), and only an active server is known to have
 * that VM already; for any other (an error after a failed deploy, a
 * server still starting or unreachable) the apply could create it.
 */
export function networkRedeployMayStart(
	server: Pick<GameServerDoc, "desiredState" | "status">
): boolean {
	return !(hibernatedForStack(server) || server.status === "active");
}

/**
 * Queue a network-only redeploy (v4: DNS, firewall, extra ports, SFTP
 * port): a `redeploy` job with `scope: "network"` that keeps the VM's
 * running state. Skipped while no stack exists or the server is
 * suspended, and merged into an already queued full job (which applies
 * the whole stack anyway). While starts are paused it is also skipped
 * when it could bring a VM up ({@link networkRedeployMayStart}); the
 * saved settings apply with the server's next deploy or wake. Returns
 * whether a job is pending for the change.
 *
 * A suspended server keeps `desiredState: "hibernated"`, also while the
 * unpaid grace sweep has woken it for its final backup, so its stack
 * reads as asleep ({@link hibernatedForStack}). A network job then would
 * apply the stack without the VM (Hetzner: `GS_RUNNING=false`, the VM
 * removed mid-backup and its address and ports handed to the waker; OVH:
 * its records skipped). Its wake (the final backup, or the one after a
 * payment) applies the whole stack with the saved settings instead.
 *
 * Neither holds for a complimentary server: its network job only writes
 * firewall rules, and a server that is to be closed must not stay open.
 * An adopted server never gets one: Alchemy did not create its network.
 */
export async function queueNetworkRedeploy(
	deps: { queue: Pick<AppDeps["queue"], "enqueue" | "startsPaused"> },
	server: Pick<
		GameServerDoc,
		| "_id"
		| "adopted"
		| "complimentary"
		| "desiredState"
		| "status"
		| "suspendedAt"
	>,
	reason: string
): Promise<boolean> {
	if (NO_STACK.has(server.status)) {
		return false;
	}
	const serverId = server._id.toString();
	if (isAdopted(server)) {
		log.info("adopted: network redeploy not queued", { reason, serverId });
		return false;
	}
	const rulesOnly = Boolean(server.complimentary);
	if (server.suspendedAt && !rulesOnly) {
		log.info("suspended: network redeploy not queued", {
			reason,
			serverId,
			status: server.status,
		});
		return false;
	}
	if (
		deps.queue.startsPaused &&
		!rulesOnly &&
		networkRedeployMayStart(server)
	) {
		log.info("starts paused: network redeploy not queued", {
			reason,
			serverId,
			status: server.status,
		});
		return false;
	}
	const job = await deps.queue.enqueue(serverId, "redeploy", {
		context: { reason },
		scope: "network",
	});
	log.info("network redeploy queued", {
		jobId: job._id.toString(),
		reason,
		serverId,
	});
	return true;
}

/** Statuses with a VM that is up or starting. */
const VM_UP = new Set([
	"provisioning",
	"installing",
	"active",
	"waking",
	"unreachable",
	"error",
]);

/** `context.reason` of the restart that applies a Static IP change. */
export const STATIC_IP_RESTART_REASON = "static_ip_changed";

export interface StaticIpApplied {
	/**
	 * `restart`: hibernate + wake queued (the server restarts); `network`:
	 * a network redeploy of the hibernated stack; `none`: no stack yet (the
	 * next deploy reads the setting).
	 */
	apply: "network" | "none" | "restart";
	server: GameServerDoc;
}

/** Whether applying a Static IP change restarts the server (hibernate + wake). */
export const staticIpChangeRestarts = (
	server: Pick<GameServerDoc, "desiredState" | "status">
): boolean => VM_UP.has(server.status) && server.desiredState === "running";

/**
 * v5 B2: apply a saved Static IP change (`staticIp` on / off) to the stack.
 * The Floating IP is part of the VM's boot config, so a running (or
 * starting) server is hibernated and woken again (queued jobs are
 * superseded; the wake reads the new setting) and its status message says
 * it restarts ({@link STATIC_IP_RESTART_MESSAGE}). A stack without a VM
 * gets a network redeploy, which creates or deletes the Floating IP.
 */
export async function applyStaticIpToStack(
	deps: Pick<AppDeps, "queue" | "store">,
	server: GameServerDoc,
	reason: string
): Promise<StaticIpApplied> {
	assertNotAdopted(server, "take a Static IP");
	const serverId = server._id.toString();
	if (!staticIpChangeRestarts(server)) {
		const queued = await queueNetworkRedeploy(deps, server, reason);
		return { apply: queued ? "network" : "none", server };
	}
	await deps.queue.cancelQueued(
		serverId,
		"Superseded by the Static IP restart"
	);
	const updated =
		(await deps.store.update(serverId, {
			$set: {
				desiredState: "running",
				statusMessage: STATIC_IP_RESTART_MESSAGE,
			},
		})) ?? server;
	const context = { change: reason, reason: STATIC_IP_RESTART_REASON };
	await deps.queue.enqueue(serverId, "hibernate", { context });
	await deps.queue.enqueue(serverId, "wake", { context });
	log.info("static ip restart queued", { reason, serverId });
	return { apply: "restart", server: updated };
}
