import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import type { VmRoundUp } from "@alchemy/db/models/game-server-billing";
import type { ProvisionJobDoc } from "@alchemy/db/models/provision-job.model";
import { NETWORK_UPDATE_FAILED } from "@alchemy/shared/admin-servers";
import { HOST_KEY_MISMATCH_CODE } from "@alchemy/shared/fleet";
import type { UpdateQuery } from "mongoose";

import { createLogger } from "../lib/logger";
import { providerRefusalOf } from "../nodes/provider-refusal";
import { accountEvent } from "../services/account-events";
import { PLAN_CHANGE_REASON } from "../services/plan-change";
import type { ServerStore } from "../services/server-store";
import {
	type DriverResult,
	type DriverServer,
	hibernatedForStack,
	type ProvisionDriver,
} from "./drivers/types";
import { isAccountLimitError } from "./error-class";
import type { JobLog } from "./job-log";
import { RUNNING_STATUS, runningMessage } from "./lifecycle";

/**
 * What a provision job writes on its server while it runs and when it ends
 * (token rotation, address and Hetzner fields, a destroyed server's
 * release), and the failures that are never retried.
 */

const log = createLogger("provisioner");

/**
 * v2 fields set by a successful job: the waker the Floating IP points at
 * (F1; only a hibernate keeps one) and the end of a plan change (F6).
 * Every successful job applies the plan in force (wake / redeploy / deploy
 * boot `planId`'s server type; a hibernate leaves it for the next wake), so
 * only the first hibernate of a plan change keeps `pendingPlanId`. That also
 * clears the marker when a context-less job superseded the change.
 */
export function v2SuccessFields(
	job: Pick<ProvisionJobDoc, "action" | "context">,
	result: DriverResult
): Record<string, unknown> {
	const set: Record<string, unknown> = {
		wakerServerId:
			job.action === "hibernate" ? (result.wakerServerId ?? null) : null,
	};
	const { context } = job;
	const midPlanChange =
		context?.reason === PLAN_CHANGE_REASON && context.final !== true;
	if (!midPlanChange) {
		set.pendingPlanId = null;
	}
	return set;
}

/**
 * v4: whether a job rotates the agent token. Destroys never do; network
 * jobs only when the stack re-applies a running VM's agent.
 */
export function rotatesToken(
	job: Pick<ProvisionJobDoc, "action" | "scope">,
	server: Pick<DriverServer, "desiredState" | "status">,
	driver: Pick<ProvisionDriver, "networkJobsRedeployAgent">
): boolean {
	if (job.action === "destroy") {
		return false;
	}
	if (job.scope !== "network") {
		return true;
	}
	return (
		driver.networkJobsRedeployAgent === true && !hibernatedForStack(server)
	);
}

/** Server fields while a job runs (a network job keeps the status). */
export function runningFields(
	job: Pick<ProvisionJobDoc, "action" | "attempts" | "maxAttempts" | "scope">,
	nextTokenHash: string | null
): Record<string, unknown> {
	return {
		...(nextTokenHash ? { agentTokenHashNext: nextTokenHash } : {}),
		...(job.scope === "network"
			? { statusMessage: "Applying network changes" }
			: {
					status: RUNNING_STATUS[job.action],
					statusMessage: runningMessage(
						job.action,
						job.attempts,
						job.maxAttempts
					),
				}),
	};
}

/** Status message of a server whose network job failed. */
export const networkFailureMessage = (
	message: string,
	retryInMs: number | null
): string =>
	retryInMs === null
		? `${NETWORK_UPDATE_FAILED}: ${message.slice(0, 300)}`
		: `${NETWORK_UPDATE_FAILED}; retrying in ${Math.round(retryInMs / 1000)}s`;

/** A destroyed server's vanity label is free again (v4 F5). */
export function releasedLabel(
	action: ProvisionJobDoc["action"]
): UpdateQuery<GameServerFields> {
	return action === "destroy" ? { $unset: { subdomain: "" } } : {};
}

/**
 * Fields of a destroyed server. v4 F5: the stage (with the label's DNS
 * records) is gone, so its custom domains are released (and the vanity
 * label is unset) for other servers.
 */
export function destroyedFields(now: Date): Record<string, unknown> {
	return {
		customDomains: [],
		deletedAt: now,
		desiredState: "deleted",
		localPort: null,
		"publicStatus.enabled": false,
	};
}

/**
 * What a successful job appends to its server: the ended VM lifetime for
 * the usage meter and, the first time it is destroyed, the event for the
 * owner's account webhook (issue #107). A destroy that runs again finds
 * `deletedAt` set (its status is "deleting" again by then).
 */
export function pushedOnSuccess(
	action: ProvisionJobDoc["action"],
	roundUp: VmRoundUp | null,
	server: Pick<GameServerFields, "deletedAt" | "status" | "userId"> | null
): UpdateQuery<GameServerFields> {
	const push: Record<string, unknown> = {};
	if (
		action === "destroy" &&
		server &&
		!server.deletedAt &&
		server.status !== "deleted"
	) {
		push.accountEvents = accountEvent("server.deleted", server.userId);
	}
	if (roundUp) {
		push["billing.vmRoundUps"] = roundUp;
	}
	return Object.keys(push).length > 0 ? { $push: push } : {};
}

/**
 * Before the driver opens a closed server: it no longer counts as closed,
 * also when the job fails halfway.
 */
export async function markOpening(
	store: Pick<ServerStore, "update">,
	server: Pick<DriverServer, "_id" | "complimentary">
): Promise<void> {
	const { complimentary } = server;
	if (
		complimentary?.inbound === "open" &&
		complimentary.appliedInbound === "closed"
	) {
		await store.update(server._id.toString(), {
			$set: { "complimentary.appliedInbound": null },
		});
	}
}

/** Address, firewall and Hetzner fields a successful job reported. */
export function driverResultFields(
	result: DriverResult
): Record<string, unknown> {
	const set: Record<string, unknown> = {};
	for (const key of ["ipv4", "ipv6", "hostname"] as const) {
		if (result[key] !== undefined) {
			set[key] = result[key];
		}
	}
	if (result.inbound) {
		set["complimentary.appliedInbound"] = result.inbound;
	}
	for (const [key, value] of Object.entries(result.hetzner ?? {})) {
		set[`hetzner.${key}`] = value;
	}
	return set;
}

/**
 * v7 L5: a pinned host key mismatch is never retried (the next attempt
 * would talk to the same host); logged with HOST_KEY_MISMATCH_CODE.
 */
export function hostKeyMismatchHit(
	job: Pick<ProvisionJobDoc, "action" | "serverId">,
	jobLog: Pick<JobLog, "line">,
	message: string
): boolean {
	if (!message.includes(HOST_KEY_MISMATCH_CODE)) {
		return false;
	}
	jobLog.line(
		"SSH host key mismatch: not retrying. Check the VM before redeploying (see the host key runbook)."
	);
	log.error("ssh host key mismatch in a provision job", {
		action: job.action,
		code: HOST_KEY_MISMATCH_CODE,
		serverId: job.serverId.toString(),
	});
	return true;
}

/**
 * A provider's refusal (its cost guard has stopped the resource group, or
 * the VM was removed outside Alchemy) is never retried: the queue must not
 * start or recreate by itself what the guard stopped. Only a new request
 * asks the provider again, and meets the same check.
 */
export function providerRefusalHit(
	job: Pick<ProvisionJobDoc, "action" | "serverId">,
	jobLog: Pick<JobLog, "line">,
	error: unknown
): boolean {
	const refusal = providerRefusalOf(error);
	if (!refusal) {
		return false;
	}
	jobLog.line(
		`Refused by the provider (${refusal.code}): not retrying. Nothing is started or recreated until it is asked for again.`
	);
	log.warn("provider refused a provision job", {
		action: job.action,
		code: refusal.code,
		serverId: job.serverId.toString(),
	});
	return true;
}

/** v5 B3: a hit account limit does not free itself; never retry it. */
export function accountLimitHit(
	job: Pick<ProvisionJobDoc, "action" | "serverId">,
	jobLog: Pick<JobLog, "line">,
	message: string
): boolean {
	if (!isAccountLimitError(message)) {
		return false;
	}
	jobLog.line(
		"Hetzner account limit reached: not retrying (raise the limit, then retry)"
	);
	log.error("hetzner account limit hit by a provision job", {
		action: job.action,
		serverId: job.serverId.toString(),
	});
	return true;
}
