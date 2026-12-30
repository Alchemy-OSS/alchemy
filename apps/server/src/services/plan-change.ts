import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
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
	planWithVolumeIn,
	volumeFloorGb,
} from "@alchemy/shared/plans";

import {
	EXTRA_STORAGE_FIELD,
	extraStorageAllowed,
	planCostsMore,
	serverExtraStorageGb,
} from "../addons/extra-storage";
import { assertOwnerPaid } from "../billing/account-unpaid";
import {
	assertNotPartnerSold,
	PARTNER_PLAN_FIXED,
} from "../billing/partner-checkout";
import { planDifferenceFields } from "../billing/plan-difference";
import { assertNotAdopted, outsideBilling } from "../lib/adopted";
import { ApiHttpError, badRequest, conflict } from "../lib/errors";
import { takesConsoleCommands } from "../lib/game-rules";
import { createLogger, errorMessage } from "../lib/logger";
import { tryWithLease, waitWithLease } from "../lib/server-action-lock";
import { assertStartsAllowed, type StartsSwitch } from "../lib/starts-paused";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import { planAddonsLockName } from "./plan-addons-store";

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

/** #277: a paid trial upgrade whose plan the owner replaced meanwhile. */
export const UPGRADE_REPLACED = "upgrade_replaced";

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
	server: Pick<
		GameServerDoc,
		"capacityTier" | "gameId" | "hetzner" | "location" | "planId"
	>,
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
	if (server.capacityTier === "value") {
		throw planChangeInvalid({
			code: "value_tier",
			message:
				"A Value server keeps its size. For a bigger server, deploy a new one on the plan you want",
			ok: false,
		});
	}
	// v5 B1: a Volume of unknown size counts at its pre-v5 size.
	const dataDiskGb = volumeFloorGb({
		location: server.location,
		planId: current.id,
		storedVolumeGb: server.hetzner?.volumeGb,
		volumeExists: Boolean(server.hetzner?.volumeId),
	});
	// Issue #100: a Hetzner location keeps its smaller Volumes.
	const here = {
		current: planWithVolumeIn(current, server.location),
		target: planWithVolumeIn(target, server.location),
	};
	const plain = validatePlanChange({
		...here,
		currentVolumeGb: dataDiskGb,
		game,
		location: server.location,
	});
	const { check, extraStorageGb } = planChangeWithExtraStorage({
		...here,
		allowed: options.extraStorage === true,
		check: plain,
		dataDiskGb,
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
export function changeServerPlan(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store">,
	server: GameServerDoc,
	targetPlanId: string,
	userId: string,
	options: PlanChangeOptions = {}
): Promise<PlanChangeResult> {
	// #64: one change per server at a time (409 while one runs), on the
	// server as saved now, so a double submit changes billing once.
	const serverId = server._id.toString();
	return tryWithLease(
		`plan-change:${serverId}`,
		120_000,
		() =>
			// Nor while its plan add-ons change: they follow the plan.
			waitWithLease(
				planAddonsLockName(serverId),
				120_000,
				async () => {
					const fresh = (await deps.store.findById(serverId)) ?? server;
					return await applyPlanChange(
						deps,
						fresh,
						targetPlanId,
						userId,
						options
					);
				},
				10_000
			),
		() => {
			throw conflict(
				"A plan change for this server is already running",
				"invalid_state"
			);
		}
	);
}

interface PlanChangeOptions {
	/** `ChangePlanInput.extraStorageGb`: the extra storage the owner accepted. */
	extraStorageGb?: number;
	/**
	 * The subscription is already on the target: a paid trial upgrade, which
	 * applies only while it is the server's `pendingUpgradePlanId` (#277).
	 */
	skipBilling?: boolean;
}

/** #277: a paid trial upgrade applies only while it is the waiting one. */
function assertUpgradeWaiting(
	server: Pick<GameServerDoc, "billing">,
	targetPlanId: string
): void {
	if (server.billing?.pendingUpgradePlanId !== targetPlanId) {
		throw conflict(
			"Another plan was chosen after this upgrade was paid",
			UPGRADE_REPLACED
		);
	}
}

/** The plan fields a change stores on the server. */
function changedPlanSet(
	server: GameServerDoc,
	target: Plan,
	needsJobs: boolean,
	billedMore: boolean,
	isPaidUpgrade: boolean
) {
	const replacesUpgrade =
		!isPaidUpgrade && Boolean(server.billing?.pendingUpgradePlanId);
	return {
		// #277: the owner chose again, so the waiting trial upgrade is off.
		...(replacesUpgrade ? { "billing.pendingUpgradePlanId": null } : {}),
		// #218: the difference of a larger plan goes on the next invoice.
		...(billedMore ? planDifferenceFields(server.billing) : {}),
		pendingPlanId: needsJobs ? target.id : null,
		planId: target.id,
		statusMessage: needsJobs
			? `Changing plan to ${target.name}`
			: server.statusMessage,
	};
}

async function applyPlanChange(
	deps: Pick<AppDeps, "billing" | "hub" | "queue" | "store">,
	server: GameServerDoc,
	targetPlanId: string,
	userId: string,
	options: PlanChangeOptions
): Promise<PlanChangeResult> {
	assertNotAdopted(server, "change plans");
	assertNotPartnerSold(server, PARTNER_PLAN_FIXED);
	const serverId = server._id.toString();
	if (options.skipBilling) {
		assertUpgradeWaiting(server, targetPlanId);
	}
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
				...changedPlanSet(
					server,
					target,
					needsJobs,
					raises && billingUpdated,
					options.skipBilling === true
				),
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
