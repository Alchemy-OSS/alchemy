import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { getPlan } from "@alchemy/shared/plans";
import { ApiHttpError } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import { changeServerPlan, UPGRADE_REPLACED } from "./plan-change";

/**
 * Paid trial upgrades: end the trial and move the server to the paid
 * plan, or record the plan for a retry (split from plan-change.ts).
 */
const log = createLogger("trial-upgrade");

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
	// #277: never clears the upgrade of another plan.
	const finish = () =>
		deps.store.update(
			serverId,
			{ $set: { "billing.pendingUpgradePlanId": null } },
			{ "billing.pendingUpgradePlanId": planId }
		);
	try {
		if (server.planId !== planId) {
			await changeServerPlan(deps, server, planId, server.userId, {
				skipBilling: true,
			});
		}
		await finish();
		return true;
	} catch (error) {
		const code = error instanceof ApiHttpError ? error.code : null;
		if (code === UPGRADE_REPLACED) {
			return true;
		}
		const permanent = code !== null && PERMANENT_UPGRADE_ERRORS.has(code);
		log.warn("paid trial upgrade: plan change failed", {
			error: errorMessage(error),
			permanent,
			planId,
			serverId,
		});
		// Else it stays recorded (`applyPaidTrialUpgrade`) for the next sweep.
		if (permanent && (await finish())) {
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
	// #64: `order.paid` and `subscription.active` of one payment can arrive
	// at once; only the one that ended the trial applies the upgrade.
	if (!ended) {
		return;
	}
	await applyUpgradePlan(deps, ended, planId);
}

type TrialEnder = (
	server: GameServerDoc,
	extra: Record<string, unknown>
) => Promise<GameServerDoc | null>;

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
