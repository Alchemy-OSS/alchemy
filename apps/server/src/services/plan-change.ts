import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { ChangePlanResponse } from "@alchemy/shared/api";
import { planChangeWithExtraStorage } from "@alchemy/shared/extra-storage";
import { GAMES } from "@alchemy/shared/games";
import {
	type PlanChangeCheck,
	validatePlanChange,
} from "@alchemy/shared/plan-change";
import {
	getPlan,
	PLANS,
	type Plan,
	volumeFloorGb,
} from "@alchemy/shared/plans";

import {
	EXTRA_STORAGE_FIELD,
	extraStorageAllowed,
	planCostsMore,
	serverExtraStorageGb,
} from "../addons/extra-storage";
import { assertOwnerPaid } from "../billing/account-unpaid";
import { assertNotAdopted, outsideBilling } from "../lib/adopted";
import { ApiHttpError, badRequest, conflict } from "../lib/errors";
import { takesConsoleCommands } from "../lib/game-rules";
import { createLogger, errorMessage } from "../lib/logger";
import { assertStartsAllowed, type StartsSwitch } from "../lib/starts-paused";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";

const log = createLogger("plan-change");

/** Statuses in which the plan can be changed (F6). */
export const PLAN_CHANGEABLE = new Set([
	"active",
	"installing",
	"hibernated",
	"unreachable",
	"error",
]);
const BLOCKING_JOBS = [
	"deploy",
	"redeploy",
	"wake",
	"hibernate",
	"destroy",
] as const;
/** Running VMs are hibernated, then woken on the new server type. */
const RUNNING = new Set(["active", "installing", "unreachable", "error"]);

export const PLAN_CHANGE_REASON = "plan_change";

export interface PlanChangeResult {
	apply: ChangePlanResponse["apply"];
	billingUpdated: boolean;
	server: GameServerDoc;
}

/**
 * Validate a plan change of `server` to `targetPlanId` (same plan, retired
 * target, unsupported game or location, shrinking Volume): 400
 * `plan_change_invalid`. Also run before a trial-upgrade checkout, so
 * nothing is charged for a change that cannot apply.
 */
export function assertPlanChangeValid(
	server: Pick<GameServerDoc, "gameId" | "hetzner" | "location" | "planId">,
	targetPlanId: string,
	options: {
		/**
		 * A smaller included disk is fine: the larger data disk is kept as
		 * extra storage (`extraStorageAllowed`). Off: refused as before.
		 */
		extraStorage?: boolean;
	} = {}
): {
	check: Extract<PlanChangeCheck, { ok: true }>;
	current: Plan;
	/** The data disk the check counted (stored size or its floor), in GB. */
	dataDiskGb: number;
	/** GB of extra storage the server has after the change (0: none). */
	extraStorageGb: number;
	/** Today's refusal when only extra storage made the change possible. */
	refusal: Extract<PlanChangeCheck, { ok: false }> | null;
	target: Plan;
} {
	const current = PLANS[server.planId];
	const target = getPlan(targetPlanId);
	const game = GAMES[server.gameId];
	if (!(current && target && game)) {
		throw badRequest("Unknown plan");
	}
	// v5 B1: a Volume of unknown size counts at its pre-v5 size.
	const dataDiskGb = volumeFloorGb({
		planId: current.id,
		storedVolumeGb: server.hetzner?.volumeGb,
		volumeExists: Boolean(server.hetzner?.volumeId),
	});
	const plain = validatePlanChange({
		current,
		currentVolumeGb: dataDiskGb,
		game,
		location: server.location,
		target,
	});
	const { check, extraStorageGb } = planChangeWithExtraStorage({
		allowed: options.extraStorage === true,
		check: plain,
		current,
		dataDiskGb,
		target,
	});
	if (!check.ok) {
		throw planChangeInvalid(check);
	}
	return {
		check,
		current,
		dataDiskGb,
		extraStorageGb,
		refusal: plain.ok ? null : plain,
		target,
	};
}

function planChangeInvalid(
	check: Extract<PlanChangeCheck, { ok: false }>
): ApiHttpError {
	return new ApiHttpError(400, "plan_change_invalid", check.message, {
		code: check.code,
	});
}

/**
 * Extra storage is only added (or raised) when the request repeats the GB
 * the client showed the owner (`ChangePlanInput.extraStorageGb`). Without
 * it the answer is today's refusal (old clients never pay for something
 * they did not see); a different number is 409 `extra_storage_changed`
 * with the right one. Lowering or removing it needs nothing.
 */
export function assertExtraStorageAccepted(input: {
	accepted: number | undefined;
	currentExtraGb: number;
	extraStorageGb: number;
	refusal: Extract<PlanChangeCheck, { ok: false }> | null;
}): void {
	const { accepted, currentExtraGb, extraStorageGb, refusal } = input;
	if (extraStorageGb <= currentExtraGb || accepted === extraStorageGb) {
		return;
	}
	if (accepted === undefined && refusal) {
		throw planChangeInvalid(refusal);
	}
	throw new ApiHttpError(
		409,
		"extra_storage_changed",
		`This change needs ${extraStorageGb} GB of extra storage. Check the new price and confirm again.`,
		{ extraStorageGb }
	);
}

/** Activity words for the data disk of a plan change ("" when nothing changes). */
function dataDiskNote(input: {
	currentExtraGb: number;
	dataDiskGb: number;
	extraStorageGb: number;
	keepsLargerVolume: boolean;
}): string {
	const { currentExtraGb, dataDiskGb, extraStorageGb } = input;
	if (extraStorageGb > 0 && extraStorageGb !== currentExtraGb) {
		return ` (keeps the ${dataDiskGb} GB data disk with ${extraStorageGb} GB of extra storage)`;
	}
	if (extraStorageGb === 0 && currentExtraGb > 0) {
		return " (extra storage removed: the plan includes the whole data disk)";
	}
	// v5 B1: the free move off a retired plan keeps its larger Volume.
	return input.keepsLargerVolume ? " (keeps the larger data volume)" : "";
}

/**
 * Pins the size of a kept larger Volume. After the change the provisioner
 * floors the Volume with the NEW plan id (`volumeFloorFor`), and for a
 * Volume of unknown size (pre-v5, never reported) that floor can be below
 * the real disk. Storing the size the check counted keeps every later
 * deploy at or above it. It never lowers a stored size: `dataDiskGb` is at
 * least the stored one.
 */
export function keptVolumeSet(
	server: Pick<GameServerDoc, "hetzner">,
	dataDiskGb: number,
	keepsLargerVolume: boolean
): Record<string, number> {
	if (!keepsLargerVolume || server.hetzner?.volumeGb === dataDiskGb) {
		return {};
	}
	return { "hetzner.volumeGb": dataDiskGb };
}

/**
 * Starts paused: a server that is not asleep restarts (hibernate + wake)
 * to change plan, so a user's request is refused (503 `starts_paused`)
 * before a trial ends, a checkout opens or billing moves. An asleep
 * server changes plan as always: nothing starts.
 */
export function assertPlanRestartAllowed(
	pause: StartsSwitch,
	server: Pick<GameServerDoc, "status">
): void {
	if (server.status !== "hibernated") {
		assertStartsAllowed(pause);
	}
}

/** The price and limits of plan add-ons follow the plan: remove them first. */
function assertNoPlanAddons(server: Pick<GameServerDoc, "planAddons">): void {
	const addons = server.planAddons;
	if ((addons?.extraMemoryGb ?? 0) > 0 || (addons?.extraServers ?? 0) > 0) {
		throw conflict(
			"Remove the extra memory and extra servers before changing the plan",
			"plan_addons_active"
		);
	}
}

/**
 * Change a server's plan (F6): validate, move the subscription, persist
 * `planId` + `pendingPlanId`, then apply. Hibernated servers apply on the
 * next wake (a hibernate job re-applies the stack first when the Volume
 * grows). Running servers hibernate and wake again: replacing a VM while
 * its Volume is attached is not safe, and the Volume can only be resized
 * while detached. `pendingPlanId` is cleared by the worker when the last
 * job of the change succeeds.
 */
export async function changeServerPlan(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store">,
	server: GameServerDoc,
	targetPlanId: string,
	userId: string,
	options: {
		/** `ChangePlanInput.extraStorageGb`: the extra storage the owner accepted. */
		extraStorageGb?: number;
		/** The subscription is already on the target (a paid trial upgrade). */
		skipBilling?: boolean;
	} = {}
): Promise<PlanChangeResult> {
	assertNotAdopted(server, "change plans");
	const serverId = server._id.toString();
	if (
		server.desiredState === "deleted" ||
		!PLAN_CHANGEABLE.has(server.status)
	) {
		throw conflict(
			`The plan cannot be changed while the server is ${server.status}`,
			"invalid_state"
		);
	}
	assertNoPlanAddons(server);
	if (await deps.queue.hasPendingJob(serverId, [...BLOCKING_JOBS])) {
		throw conflict(
			"Wait for the running infrastructure job to finish, then retry",
			"invalid_state"
		);
	}
	// A paid trial upgrade goes on while starts are paused: the queue holds
	// its restart until the switch is off, and the game keeps running.
	if (!options.skipBilling) {
		assertPlanRestartAllowed(deps.queue, server);
	}
	const { check, current, dataDiskGb, extraStorageGb, refusal, target } =
		assertPlanChangeValid(server, targetPlanId, {
			extraStorage: extraStorageAllowed(server, deps.billing.mode),
		});
	const currentExtraGb = serverExtraStorageGb(server);
	assertExtraStorageAccepted({
		accepted: options.extraStorageGb,
		currentExtraGb,
		extraStorageGb,
		refusal,
	});
	const raises = planCostsMore(
		server.location,
		deps.billing.mode,
		{ extraGb: currentExtraGb, plan: current },
		{ extraGb: extraStorageGb, plan: target }
	);
	if (raises && !(options.skipBilling || outsideBilling(server))) {
		await assertOwnerPaid(deps.billing, server.userId);
	}
	const { updated: billingUpdated } = options.skipBilling
		? { updated: false }
		: await deps.billing.changePlan(server, target);
	const from = server.planId;
	const hibernated = server.status === "hibernated";
	const needsJobs = !hibernated || check.volumeGrows;
	// The larger Volume is kept: a move to a smaller plan with extra storage,
	// or v5 B1's move off a retired plan to its successor.
	const keepsLargerVolume = check.keepsLargerVolume === true;
	const saved =
		(await deps.store.update(serverId, {
			$set: {
				pendingPlanId: needsJobs ? target.id : null,
				planId: target.id,
				statusMessage: needsJobs
					? `Changing plan to ${target.name}`
					: server.statusMessage,
				...keptVolumeSet(server, dataDiskGb, keepsLargerVolume),
				...(extraStorageGb === currentExtraGb
					? {}
					: { [EXTRA_STORAGE_FIELD]: extraStorageGb }),
			},
		})) ?? server;
	await logActivity({
		message: `Plan changed from ${current.name} to ${target.name}${dataDiskNote({ currentExtraGb, dataDiskGb, extraStorageGb, keepsLargerVolume })}`,
		metadata: {
			billingUpdated,
			from,
			keepsLargerVolume,
			to: target.id,
			...(extraStorageGb === currentExtraGb
				? {}
				: {
						dataDiskGb,
						extraStorageGb,
						previousExtraStorageGb: currentExtraGb,
					}),
		},
		serverId,
		type: "server.plan_changed",
		userId,
	});
	const context = { from, reason: PLAN_CHANGE_REASON, to: target.id };
	if (hibernated) {
		if (check.volumeGrows) {
			await deps.queue.enqueue(serverId, "hibernate", {
				context: { ...context, final: true },
			});
		}
		return { apply: "immediate", billingUpdated, server: saved };
	}
	// The warning is a console command: only for games that read stdin.
	if (
		RUNNING.has(server.status) &&
		deps.hub.isConnected(serverId) &&
		takesConsoleCommands(server.gameId)
	) {
		await deps.hub
			.call(serverId, "console.command", {
				command: `say Server is restarting to change plan (${target.name})`,
			})
			.catch((error) =>
				log.debug("plan change warning not sent", {
					error: errorMessage(error),
					serverId,
				})
			);
	}
	const running =
		(await deps.store.update(serverId, {
			$set: { desiredState: "running" },
		})) ?? saved;
	await deps.queue.enqueue(serverId, "hibernate", { context });
	await deps.queue.enqueue(serverId, "wake", {
		context: { ...context, final: true },
	});
	return { apply: "hibernate_then_redeploy", billingUpdated, server: running };
}

/** Plan-change errors that a later retry cannot fix. */
const PERMANENT_UPGRADE_ERRORS = new Set([
	"bad_request",
	"plan_change_invalid",
]);

/** v5: retries per sweep of `retryPendingTrialUpgrades`. */
const UPGRADE_RETRY_BATCH = 20;

/**
 * Apply the plan of a paid trial upgrade (or record it for a retry).
 * Returns whether nothing is left to retry.
 */
async function applyUpgradePlan(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store">,
	server: GameServerDoc,
	planId: string
): Promise<boolean> {
	const serverId = server._id.toString();
	try {
		if (server.planId !== planId) {
			await changeServerPlan(deps, server, planId, server.userId, {
				skipBilling: true,
			});
		}
		await deps.store.update(serverId, {
			$set: { "billing.pendingUpgradePlanId": null },
		});
		return true;
	} catch (error) {
		const code = error instanceof ApiHttpError ? error.code : null;
		const permanent = code !== null && PERMANENT_UPGRADE_ERRORS.has(code);
		log.warn("paid trial upgrade: plan change failed", {
			error: errorMessage(error),
			permanent,
			planId,
			serverId,
		});
		await deps.store.update(serverId, {
			$set: { "billing.pendingUpgradePlanId": permanent ? null : planId },
		});
		if (permanent) {
			await logActivity({
				message: `The paid upgrade could not move the server to the ${getPlan(planId)?.name ?? planId} plan: ${errorMessage(error)}. Change the plan from the server settings.`,
				metadata: { code, planId },
				serverId,
				type: "billing.upgrade_plan_failed",
			});
		}
		return permanent;
	}
}

/**
 * v4 F10 / v5: a trial-upgrade checkout was paid. The trial ends and the
 * billing mode switches in one update, before anything that can fail, so
 * a trial never ends while the server is still billed as "free". The plan
 * change is attempted next; when it cannot apply yet (the server is
 * waking, a job is pending) it is recorded as
 * `billing.pendingUpgradePlanId` and retried by the maintenance loop.
 */
export async function applyPaidTrialUpgrade(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store"> & {
		trial: { endTrial: TrialEnder };
	},
	serverId: string,
	planId: string,
	now = new Date()
): Promise<void> {
	const server = await deps.store.findById(serverId);
	if (!server?.trial?.active) {
		return;
	}
	const mode = deps.billing.mode === "usage" ? "usage" : "subscription";
	const ended = await deps.trial.endTrial(server, {
		"billing.meteredThrough": mode === "usage" ? now : null,
		"billing.mode": mode,
		"billing.pendingUpgradePlanId": planId,
	});
	await applyUpgradePlan(deps, ended, planId);
}

type TrialEnder = (
	server: GameServerDoc,
	extra: Record<string, unknown>
) => Promise<GameServerDoc>;

/**
 * v5: retry the plan change of paid trial upgrades that could not apply
 * when the payment arrived. Returns the number applied (or given up).
 */
export async function retryPendingTrialUpgrades(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store">
): Promise<number> {
	const servers = await GameServer.find({
		"billing.pendingUpgradePlanId": { $type: "string" },
		desiredState: { $ne: "deleted" },
	})
		.limit(UPGRADE_RETRY_BATCH)
		.exec();
	let done = 0;
	for (const server of servers) {
		const planId = server.billing?.pendingUpgradePlanId;
		if (planId && (await applyUpgradePlan(deps, server, planId))) {
			done += 1;
		}
	}
	return done;
}
