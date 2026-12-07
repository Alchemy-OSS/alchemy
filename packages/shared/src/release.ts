import {
	type CatalogAddonId,
	isAddonReleased,
	payWithReleased,
} from "./addon-catalog";

/**
 * Features that stay hidden until they are finished: a catalog add-on
 * (released by its `status` in `./addon-catalog`) or paying with credits
 * (released by `PAY_WITH_STATUS`). Nothing else decides it: the API
 * mounts a gated route group only when its feature is released, and the
 * OpenAPI document, SDK, MCP tools and docs list only released routes
 * ({@link releasedRoutes}).
 */
export type ReleaseFeature = CatalogAddonId | "credits";

/**
 * What a gated route belongs to: one feature, or several of which any
 * one being released is enough (the databases routes serve three
 * engines).
 */
export type ReleaseGate = ReleaseFeature | readonly ReleaseFeature[];

/** Whether a feature is released. */
export function isReleased(feature: ReleaseFeature): boolean {
	return feature === "credits"
		? payWithReleased("credits")
		: isAddonReleased(feature);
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
