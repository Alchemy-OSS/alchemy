import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { getGame } from "@alchemy/shared/games";
import {
	getPlan,
	isLocationOpen,
	planAvailableIn,
	planSupportsGame,
} from "@alchemy/shared/plans";

import { recordUpgradeCheckout } from "../billing/trial-upgrade-checkouts";
import { badRequest, conflict } from "../lib/errors";
import { tryWithLease } from "../lib/server-action-lock";
import { assertStartsAllowed } from "../lib/starts-paused";
import { assertCanSell, capacityUnavailable } from "../services/server-rules";
import type { AppDeps } from "../types";

/**
 * v5 B3: a plan change boots the target's server type in the server's
 * location; refuse it (409 `capacity_unavailable`) while that is sold out.
 * Pricing v3: the monthly caps are costed on the open locations only
 * (Helsinki in Europe), so a server elsewhere keeps its plan and is
 * refused a new one (`region_closed`) rather than sold a cap that loses
 * money there.
 * Unknown or non-sellable targets are left to `validatePlanChange`.
 */
export async function assertPlanInStock(
	deps: AppDeps,
	server: GameServerDoc,
	planId: string
): Promise<void> {
	const target = getPlan(planId);
	if (!(target?.sellable && target.id !== server.planId)) {
		return;
	}
	if (!isLocationOpen(server.location)) {
		throw capacityUnavailable({
			location: server.location,
			planId: target.id,
			reason: "region_closed",
		});
	}
	if (
		planAvailableIn(target, server.location) &&
		!(await deps.availability.inStock(target.id, server.location))
	) {
		throw capacityUnavailable({
			location: server.location,
			planId: target.id,
			reason: "sold_out",
		});
	}
}

/**
 * Checkout for upgrading a trial server (subscription billing): remembers
 * the target plan; `BillingService.markPaid` ends the trial and applies it.
 */
export async function startTrialUpgradeCheckout(
	deps: AppDeps,
	server: GameServerDoc,
	planId: string,
	user: { email: string; id: string; name: string }
): Promise<{ id: string; url: string }> {
	// Starts paused: no trial, asleep or not, is sold a plan it cannot start on.
	assertStartsAllowed(deps.config);
	const target = getPlan(planId);
	const game = getGame(server.gameId);
	if (!(target && game && planSupportsGame(target, game))) {
		throw badRequest("That plan cannot run this game");
	}
	if (!planAvailableIn(target, server.location)) {
		throw badRequest(
			`The ${target.name} plan is not available in this location`
		);
	}
	// v5 B1/B3: no checkout for a retired, closed or sold-out plan.
	await assertCanSell(deps, {
		location: server.location,
		plan: target,
		skipCapacity: true,
		staticIp: false,
	});
	const serverId = server._id.toString();
	// #64: one upgrade checkout at a time; a parallel submit gets 409 instead
	// of a second checkout that would replace the first one's id.
	return tryWithLease(
		`checkout:${serverId}`,
		60_000,
		async () => {
			const checkout = await deps.billing.createCheckout(
				{
					_id: server._id,
					location: server.location,
					planId: target.id,
					slug: server.slug,
				},
				{ email: user.email, id: user.id, name: user.name }
			);
			// #89: earlier checkouts stay listed, so paying one of them still
			// upgrades the server (or is flagged for a refund).
			await deps.store.update(
				serverId,
				recordUpgradeCheckout(checkout.id, target.id)
			);
			return checkout;
		},
		() => {
			throw conflict(
				"A checkout is already being opened",
				"action_in_progress"
			);
		}
	);
}
