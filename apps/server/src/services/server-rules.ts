import type {
	GameServerDoc,
	GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	type CapacityUnavailableDetails,
	isPlanInStock,
} from "@alchemy/shared/availability";
import { type GameDefinition, getGame } from "@alchemy/shared/games";
import {
	isLocationOpen,
	isV9PlanId,
	LOCATIONS,
	type LocationId,
	openLocationList,
	type Plan,
	planTakesAddons,
	planVolumeGbIn,
} from "@alchemy/shared/plans";
import { soldOutAlternatives } from "@alchemy/shared/sold-out";

import { assertNotAdopted } from "../lib/adopted";
import { ApiHttpError, conflict } from "../lib/errors";
import type { HetznerAvailability } from "../lib/hetzner-availability";
import { assertPlanOnSale } from "../price-watch/sale-guard";
import type { CapacityGauge } from "./capacity-gauge";
import type { PaidHosts } from "./paid-host-wiring";

/** 400 `plan_not_sellable` (v5 B1). */
export const planNotSellable = (plan: Plan) =>
	new ApiHttpError(
		400,
		"plan_not_sellable",
		`${plan.name} is no longer offered to new servers`,
		{ planId: plan.id, successorPlanId: plan.successorPlanId ?? null }
	);

/** The open regions' cities ("Falkenstein, Nuremberg and Helsinki"). */
function openCities(): string {
	const cities = openLocationList().map((location) => location.city);
	return cities.length > 1
		? `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}`
		: cities.join("");
}

/** 409 `capacity_unavailable` with `CapacityUnavailableDetails`. */
export function capacityUnavailable(
	details: CapacityUnavailableDetails
): ApiHttpError {
	const { city } = LOCATIONS[details.location];
	const messages: Record<CapacityUnavailableDetails["reason"], string> = {
		account_limit: "We are at capacity right now; please try again later",
		region_closed: `New servers can be created in ${openCities()} only`,
		sold_out: `This plan is sold out in ${city} right now; pick another location or a bigger plan, or join the waitlist`,
		value_sold_out: `Value capacity is taken in ${city} right now; the Performance plan is ready to deploy there`,
	};
	return new ApiHttpError(
		409,
		"capacity_unavailable",
		messages[details.reason],
		details
	);
}

export interface SellDeps {
	availability: Pick<HetznerAvailability, "availability">;
	capacity: Pick<CapacityGauge, "blockingResource">;
	/** Where the v9 plans run; absent or without a placer: nowhere. */
	paidHosts?: Pick<PaidHosts, "placer">;
}

/** Whether a v9 plan has a paid host with room now (true for other plans). */
async function paidHostInStock(
	deps: Pick<SellDeps, "paidHosts">,
	plan: Plan,
	location: LocationId
): Promise<boolean> {
	if (!isV9PlanId(plan.id)) {
		return true;
	}
	const placer = deps.paidHosts?.placer;
	return Boolean(await placer?.place({ location, planId: plan.id }));
}

/** Refuses a plan that is not offered to new servers in `location`. */
function assertOffered(
	plan: Plan,
	location: LocationId,
	extraServer = false
): void {
	if (!(extraServer ? planTakesAddons(plan) : plan.sellable)) {
		throw planNotSellable(plan);
	}
	// The price watch paused new sales of the plan in this zone.
	assertPlanOnSale(plan, location);
	if (!isLocationOpen(location)) {
		throw capacityUnavailable({
			location,
			planId: plan.id,
			reason: "region_closed",
		});
	}
}

/**
 * v5 B1/B3/B5: whether a new server (create, checkout, trial upgrade) of
 * `plan` may be sold in `location`, checked before any Polar call:
 * the plan is sellable (400 `plan_not_sellable`), the price watch has
 * not paused it in the location's zone (409 `sale_paused`), the location is open,
 * Hetzner has stock and the account is below its limits (409
 * `capacity_unavailable` with `region_closed` / `sold_out` /
 * `account_limit`). A `sold_out` answer lists what is in stock instead
 * (`soldOutAlternatives`). A v9 plan also needs a paid host in stock.
 *
 * A server its owner pays for again (`returning`) is no new sale: a retired
 * or paused plan, a closed location and the account limits do not stop it,
 * else it would be deleted as unpaid. It still needs a machine in stock.
 */
export async function assertCanSell(
	deps: SellDeps,
	input: {
		/** An extra server of a plan its owner has: an older plan that takes add-ons passes. */
		extraServer?: boolean;
		location: LocationId;
		plan: Plan;
		/** A suspended server that is paid for again: only the stock counts. */
		returning?: boolean;
		/** Skip the account-limit check (no new resources, e.g. a checkout of an existing record). */
		skipCapacity?: boolean;
		staticIp: boolean;
	}
): Promise<void> {
	const { location, plan } = input;
	if (!input.returning) {
		assertOffered(plan, location, input.extraServer);
	}
	// Stock and the account limits are both (cached) Hetzner reads: asked at
	// once, then refused in the same order as before (sold out first).
	const [stock, hostInStock, blocking] = await Promise.all([
		deps.availability.availability(),
		paidHostInStock(deps, plan, location),
		input.skipCapacity || input.returning
			? null
			: deps.capacity.blockingResource({
					staticIp: input.staticIp,
					volumeGb: planVolumeGbIn(plan.id, location),
				}),
	]);
	if (!(hostInStock && isPlanInStock(stock, plan.id, location))) {
		throw capacityUnavailable({
			alternatives: soldOutAlternatives({
				availability: stock,
				location,
				planId: plan.id,
			}),
			location,
			planId: plan.id,
			reason: "sold_out",
		});
	}
	if (blocking) {
		throw capacityUnavailable({
			location,
			planId: plan.id,
			reason: "account_limit",
		});
	}
}

/** 409/400 `eula_required` with the game's EULA as details. */
export function eulaRequired(
	game: GameDefinition,
	status: 400 | 409 = 409
): ApiHttpError {
	return new ApiHttpError(
		status,
		"eula_required",
		status === 400
			? `Accept the ${game.eula?.name ?? "game's license"} to create this server`
			: `Accept the ${game.eula?.name ?? "game's license"} before starting the server`,
		{ eula: game.eula }
	);
}

/**
 * v5 B7: a user-initiated start, restart, redeploy, reinstall or version
 * change of a server whose game has an EULA needs it accepted (servers
 * created before v5 are prompted here once). Automatic starts (wake on
 * connect, schedules) are not gated.
 */
export function assertEulaAccepted(
	server: Pick<GameServerFields, "eula" | "gameId">
): void {
	const game = getGame(server.gameId);
	if (game?.eula && !server.eula?.acceptedAt) {
		throw eulaRequired(game);
	}
}

/** Whether the server already left the free trial (paid plan). */
export function isTrialServer(server: Pick<GameServerDoc, "trial">): boolean {
	return server.trial?.active === true;
}

/** 409 `static_ip_required`: auto-wake needs the Static IP add-on (B2). */
export const staticIpRequired = () =>
	conflict(
		"Wake-on-connect needs the Static IP add-on: turn it on first",
		"static_ip_required"
	);

/**
 * 409 `complimentary_server`: an operator's complimentary server is sized
 * by its provider's VM size and never billed, so it takes no plan change
 * and no add-on. 409 `adopted_server` for an adopted server (a machine
 * Alchemy did not create), for the same reasons.
 */
export function assertNotComplimentary(
	server: { adopted?: unknown; complimentary?: unknown },
	action: "change plans" | "take add-ons"
): void {
	assertNotAdopted(server, action);
	if (server.complimentary) {
		throw conflict(
			`Complimentary servers cannot ${action}`,
			"complimentary_server"
		);
	}
}

/** 409 `static_ip_unavailable`: trial servers (or the platform) have none (B2). */
export const staticIpUnavailable = (reason: "platform" | "trial") =>
	conflict(
		reason === "trial"
			? "Free trial servers have no static IP or wake-on-connect; upgrade the server first"
			: "Static IPs are not offered on this platform",
		"static_ip_unavailable"
	);

/**
 * v5 B2: whether the Static IP add-on (and auto-wake) may be turned on for
 * a server: never on trials, never when the platform runs without Floating
 * IPs (`GS_STABLE_IP=false`).
 */
export function assertStaticIpAllowed(
	server: {
		adopted?: unknown;
		complimentary?: unknown;
		trial?: { active?: boolean } | null;
	},
	config: { stableIp: boolean }
): void {
	assertNotComplimentary(server, "take add-ons");
	if (server.trial?.active) {
		throw staticIpUnavailable("trial");
	}
	if (!config.stableIp) {
		throw staticIpUnavailable("platform");
	}
}
