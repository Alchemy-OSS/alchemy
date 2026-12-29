import {
	type AddonStatus,
	type CatalogAddonId,
	isAddonReleased,
	payWithReleased,
} from "./addon-catalog";
import { planStorageCentsPerGb } from "./addon-prices";

/**
 * Features that stay hidden until they are finished: a catalog add-on
 * (released by its `status` in `./addon-catalog`), paying with credits
 * (released by `PAY_WITH_STATUS`), custom server images ({@link
 * CUSTOM_IMAGES_STATUS}), FastDL ({@link FASTDL_STATUS}), the plan add-ons
 * ({@link PLAN_ADDONS_STATUS}) or extra storage on monthly plans ({@link
 * PLAN_STORAGE_STATUS}). Nothing else decides it: the API mounts a gated
 * route group only when its feature is released, and the OpenAPI
 * document, SDK, MCP tools and docs list only released routes
 * ({@link releasedRoutes}).
 */
export type ReleaseFeature =
	| CatalogAddonId
	| "credits"
	| "custom-images"
	| "fastdl"
	| "plan-addons"
	| "plan-storage";

/**
 * Release status of custom server images (`./custom-image`). Planned: they
 * wait for `userns-remap` on the machines that run them and for a security
 * review, so their routes are not mounted and are in no document. After the
 * release the API's switch `CUSTOM_IMAGES_ENABLED` must be on as well: an
 * operator turns it on once the machines are ready.
 */
export const CUSTOM_IMAGES_STATUS: AddonStatus = "planned";

/**
 * Release status of FastDL for Source games (`./fastdl`). Planned: it waits
 * for its price and for a test with a real game client, so its routes and
 * its public files are not mounted and are in no document. The public files
 * also need a bucket (`PUBLIC_FILES_S3_*`) in production.
 */
export const FASTDL_STATUS: AddonStatus = "planned";

/**
 * Release status of the plan add-ons (extra memory and extra servers,
 * `./plan-addons`), the one switch that opens their routes. They are not
 * catalog add-ons (they belong to a server's plan), so they have their own
 * entry here. Released: the routes are mounted and documented, but an
 * add-on is sold only where billing can charge it (billing on and its
 * Polar product or meter configured, see the API's `planAddonOffered`);
 * with billing off nothing is sold and the panel shows nothing.
 */
export const PLAN_ADDONS_STATUS: AddonStatus = "available";

/**
 * Release status of extra storage on monthly plans (`./plan-storage`, issue
 * #82). Planned: it is complete but has no price yet. Setting this to
 * "available" is not enough on its own: without a price it stays hidden.
 */
export const PLAN_STORAGE_STATUS: AddonStatus = "planned";

/**
 * What a gated route belongs to: one feature, or several of which any
 * one being released is enough (the databases routes serve three
 * engines).
 */
export type ReleaseGate = ReleaseFeature | readonly ReleaseFeature[];

/** Whether a feature is released. */
export function isReleased(feature: ReleaseFeature): boolean {
	if (feature === "credits") {
		return payWithReleased("credits");
	}
	if (feature === "custom-images") {
		return CUSTOM_IMAGES_STATUS === "available";
	}
	if (feature === "fastdl") {
		return FASTDL_STATUS === "available";
	}
	if (feature === "plan-addons") {
		return PLAN_ADDONS_STATUS === "available";
	}
	if (feature === "plan-storage") {
		return (
			PLAN_STORAGE_STATUS === "available" && planStorageCentsPerGb() !== null
		);
	}
	return isAddonReleased(feature);
}

/** Whether a gate is open under a release rule (default: the catalog's). */
export function gateOpen(
	gate: ReleaseGate | undefined,
	released: (feature: ReleaseFeature) => boolean = isReleased
): boolean {
	if (gate === undefined) {
		return true;
	}
	return typeof gate === "string" ? released(gate) : gate.some(released);
}

/** The entries whose `release` gate is open, in their order. */
export function releasedRoutes<T extends { readonly release?: ReleaseGate }>(
	routes: readonly T[]
): T[] {
	return routes.filter((route) => gateOpen(route.release));
}
