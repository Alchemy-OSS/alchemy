import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import { PLAN_ADDON_METERS } from "@alchemy/shared/addon-meters";
import type { BillingMode } from "@alchemy/shared/billing-mode";
import {
	EXTRA_MEMORY_ADDON_ID,
	EXTRA_MEMORY_PRODUCT_SLUG,
	extraServerProductSlug,
	type PlanAddonId,
} from "@alchemy/shared/plan-addons";
import { getPlan } from "@alchemy/shared/plans";
import { isReleased } from "@alchemy/shared/release";

/** What decides whether the platform sells a plan add-on. */
export interface PlanAddonsOfferConfig {
	billingMode: BillingMode;
	/** Meter states that exist in Polar (`POLAR_LIVE_ADDON_METERS`). */
	polarLiveAddonMeters: readonly string[];
	/** `POLAR_PRODUCTS`: product id by slug. */
	polarProducts: Readonly<Record<string, string>>;
}

const EXTRA_MEMORY_METER_STATE = PLAN_ADDON_METERS[0].meterState;

/**
 * Whether the platform sells `addonId` for a server of this plan and
 * location, so nothing is sold that billing cannot charge:
 *
 * - billing off: never (no add-on is given away);
 * - subscription billing: the add-on's Polar product is mapped in
 *   `POLAR_PRODUCTS` (`extra-memory`, `extra-server-<plan>-<zone>`);
 * - usage billing: extra memory once its meter is live in Polar
 *   (`POLAR_LIVE_ADDON_METERS` has `extra_memory`); extra servers come
 *   with monthly plans only.
 */
export function planAddonOffered(
	config: PlanAddonsOfferConfig,
	addonId: PlanAddonId,
	server: Pick<GameServerDoc, "location" | "planId">
): boolean {
	if (config.billingMode === "disabled") {
		return false;
	}
	const memory = addonId === EXTRA_MEMORY_ADDON_ID;
	if (config.billingMode === "usage") {
		return (
			memory && config.polarLiveAddonMeters.includes(EXTRA_MEMORY_METER_STATE)
		);
	}
	if (memory) {
		return Boolean(config.polarProducts[EXTRA_MEMORY_PRODUCT_SLUG]);
	}
	const plan = getPlan(server.planId);
	return Boolean(
		plan && config.polarProducts[extraServerProductSlug(plan, server.location)]
	);
}

const EXTRA_SERVER_SLUG = /^extra-server-/;

/**
 * Whether the plan add-ons appear at all (`CatalogResponse.features.planAddons`):
 * released, billing on and at least one of them can be charged somewhere.
 * With billing off the panel shows nothing about them.
 */
export function planAddonsOffered(config: PlanAddonsOfferConfig): boolean {
	if (!isReleased("plan-addons") || config.billingMode === "disabled") {
		return false;
	}
	if (config.billingMode === "usage") {
		return config.polarLiveAddonMeters.includes(EXTRA_MEMORY_METER_STATE);
	}
	return Object.entries(config.polarProducts).some(
		([slug, id]) =>
			Boolean(id) &&
			(slug === EXTRA_MEMORY_PRODUCT_SLUG || EXTRA_SERVER_SLUG.test(slug))
	);
}
