import type { ProvisionJobDoc } from "@alchemy/db/models/provision-job.model";
import type {
	PrepareShutdownReason,
	PrepareShutdownResult,
} from "@alchemy/shared/protocol";

import { errorMessage } from "../lib/logger";
import { sleep } from "../lib/sleep";
import { PLAN_CHANGE_REASON } from "../services/plan-change";
import type { TunnelHub } from "../tunnel/hub";

/**
 * Getting a game VM ready to be deleted or replaced: stop the game and wait
 * until it has stopped, then (v6 M1) let the agent sync and unmount, or undo
 * that when the job fails. Used by the provisioner worker and game-ops.
 */

const GRACEFUL_STOP_TIMEOUT_MS = 90_000;
const STOP_POLL_MS = 2000;
const STOPPED_STATES = new Set<string>(["stopped", "crashed"]);

export interface GracefulStopOptions {
	pollMs?: number;
	timeoutMs?: number;
}

/**
 * Ask the agent to stop the game and wait until `status.get` reports
 * stopped/crashed. The agent answers `power.stop` after a short grace window
 * while the game may still be saving, so poll the real state before the VM is
 * hibernated or deleted. Returns false on timeout, abort or agent offline.
 */
export async function stopGameGracefully(
	hub: Pick<TunnelHub, "call" | "isConnected">,
	serverId: string,
	signal: AbortSignal,
	{
		pollMs = STOP_POLL_MS,
		timeoutMs = GRACEFUL_STOP_TIMEOUT_MS,
	}: GracefulStopOptions = {}
): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	await hub.call(serverId, "power.stop", {}, { timeoutMs });
	while (Date.now() < deadline && !signal.aborted) {
		if (!hub.isConnected(serverId)) {
			return false;
		}
		const status = await hub.call(
			serverId,
			"status.get",
			{},
			{ timeoutMs: Math.max(1000, deadline - Date.now()) }
		);
		if (STOPPED_STATES.has(status.state)) {
			return true;
		}
		await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
	}
	return false;
}

/**
 * v6 M1: the `host.prepareShutdown` reason of a job that deletes (or may
 * replace) the VM, or null. Network jobs never touch the VM.
 */
export function prepareShutdownReason(
	job: Pick<ProvisionJobDoc, "action" | "context" | "scope">
): PrepareShutdownReason | null {
	if (job.scope === "network") {
		return null;
	}
	switch (job.action) {
		case "hibernate":
			return job.context?.reason === PLAN_CHANGE_REASON
				? "plan_change"
				: "hibernate";
		case "destroy":
			return "destroy";
		case "redeploy":
			return "redeploy";
		default:
			return null;
	}
}

type ShutdownHub = Pick<TunnelHub, "call" | "isConnected"> &
	Partial<Pick<TunnelHub, "hasFeature">>;

/** What {@link prepareVmShutdown} did. */
export type PrepareShutdownOutcome =
	/** The agent ran it (or may still be running it after an error): cancel on failure. */
	| { called: true; result: PrepareShutdownResult | null }
	/** Not called: agent offline or without the feature. */
	| { called: false; reason: "offline" | "unsupported" };

function describePrepareResult(result: PrepareShutdownResult): string {
	const steps = [
		result.stoppedGame ? "game stopped" : "game was not running",
		result.synced ? "synced" : "sync failed",
		result.unmounted ? "data volume unmounted" : "data volume still mounted",
	];
	return `${steps.join(", ")} in ${result.durationMs} ms`;
}

/**
 * v6 M1: ask the agent to get the VM ready for deletion (stop the game,
 * sync, unmount the Volume) when it advertises "prepare-shutdown". Best
 * effort: an error or timeout is logged and the job goes on. A redeploy
 * may keep the VM (only the agent restarts, without remounting), so it
 * never unmounts.
 */
export async function prepareVmShutdown(
	hub: ShutdownHub,
	serverId: string,
	reason: PrepareShutdownReason,
	line: (text: string) => void
): Promise<PrepareShutdownOutcome> {
	if (!hub.isConnected(serverId)) {
		line("prepare-shutdown skipped: the agent is not connected.");
		return { called: false, reason: "offline" };
	}
	if (!hub.hasFeature?.(serverId, "prepare-shutdown")) {
		line(
			"prepare-shutdown skipped: the agent does not support it (older agent)."
		);
		return { called: false, reason: "unsupported" };
	}
	line(`Preparing the VM for shutdown (${reason})…`);
	try {
		const result = await hub.call(serverId, "host.prepareShutdown", {
			reason,
			unmount: reason !== "redeploy",
		});
		line(`prepare-shutdown: ${describePrepareResult(result)}.`);
		return { called: true, result };
	} catch (error) {
		line(`prepare-shutdown failed (${errorMessage(error)}); continuing.`);
		return { called: true, result: null };
	}
}

/**
 * v6 M1: the job failed while the VM may still exist: undo
 * `host.prepareShutdown` so the agent remounts and accepts commands again
 * (it is not left shutting down across retries). Best effort.
 */
export async function cancelVmShutdown(
	hub: ShutdownHub,
	serverId: string,
	line: (text: string) => void,
	options: { restartGame?: boolean } = {}
): Promise<void> {
	if (!hub.isConnected(serverId)) {
		line("cancel-shutdown skipped: the agent is not connected (VM gone).");
		return;
	}
	try {
		const result = await hub.call(serverId, "host.cancelShutdown", {});
		line(
			`cancel-shutdown: ${result.remounted ? "data volume remounted" : "nothing to remount"}.`
		);
	} catch (error) {
		line(`cancel-shutdown failed (${errorMessage(error)}).`);
		return;
	}
	// The agent leaves the game stopped; start it again when the server
	// should keep running (a failed redeploy), not for a hibernate/destroy.
	if (!options.restartGame) {
		line("The game stays stopped.");
		return;
	}
	try {
		await hub.call(serverId, "power.start", {});
		line("Game started again.");
	} catch (error) {
		line(`Starting the game again failed (${errorMessage(error)}).`);
	}
}
