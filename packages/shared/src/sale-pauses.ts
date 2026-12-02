import { z } from "zod";

import { type LocationId, type PriceZoneId, priceZoneOf } from "./plans";

/**
 * Items the price watch has paused for new sales: a plan in one price
 * zone, or an add-on. A paused item cannot be bought, chosen as a plan
 * change target or switched on as an add-on (409 {@link SALE_PAUSED_CODE});
 * running servers and existing subscriptions keep working unchanged.
 * Sales resume by themselves once the item's margin is back (see
 * `@alchemy/shared/price-watch/evaluate`).
 */

/** The API error code of a purchase of a paused item. */
export const SALE_PAUSED_CODE = "sale_paused";

export const SalePausesSchema = z.object({
	/** Add-on ids. */
	addons: z.array(z.string()),
	/** Plan ids per price zone id. */
	plans: z.array(z.object({ planId: z.string(), zone: z.string() })),
});
export type SalePauses = z.infer<typeof SalePausesSchema>;

export const NO_SALE_PAUSES: SalePauses = Object.freeze({
	addons: [],
	plans: [],
});

let installedPauses: SalePauses = NO_SALE_PAUSES;

/**
 * The pause list every purchase path reads (the API installs it at boot
 * and after each price watch run; the web app installs the one
 * `GET /api/catalog` returns).
 */
export function currentSalePauses(): SalePauses {
	return installedPauses;
}

/** Make `pauses` the pause list (validated); returns it. */
export function installSalePauses(pauses: SalePauses): SalePauses {
	installedPauses = SalePausesSchema.parse(pauses);
	return installedPauses;
}

/**
 * The pause list of price watch units (`plan:<id>:<zone>`,
 * `addon:<id>`, as stored by the price watch).
 */
export function salePausesFromUnits(units: readonly string[]): SalePauses {
	const pauses: SalePauses = { addons: [], plans: [] };
	for (const unit of units) {
		const [kind, id, zone] = unit.split(":");
		if (kind === "addon" && id) {
			pauses.addons.push(id);
		} else if (kind === "plan" && id && zone) {
			pauses.plans.push({ planId: id, zone });
		}
	}
	return pauses;
}

/** Whether a plan is paused in any price zone (pricing pages show the Europe base). */
export function isPlanPausedAnywhere(
	pauses: SalePauses,
	planId: string
): boolean {
	return pauses.plans.some((entry) => entry.planId === planId);
}

/** Whether a plan is paused in a price zone. */
export function isPlanPausedInZone(
	pauses: SalePauses,
	planId: string,
	zone: PriceZoneId
): boolean {
	return pauses.plans.some(
		(entry) => entry.planId === planId && entry.zone === zone
	);
}

/** Whether a plan is paused for new sales in a location's price zone. */
export function isPlanPaused(
	pauses: SalePauses,
	planId: string,
	location: LocationId
): boolean {
	return isPlanPausedInZone(pauses, planId, priceZoneOf(location).id);
}

/** Whether an add-on is paused for new sales. */
export function isAddonPaused(pauses: SalePauses, addonId: string): boolean {
	return pauses.addons.includes(addonId);
}

/** Customer copy for a paused item (purchase screen, pricing and add-on pages). */
export const SALE_PAUSED_LABEL = "Temporarily unavailable";

/** One plain sentence explaining a paused item to a customer. */
export function salePausedMessage(name: string): string {
	return `${name} is temporarily unavailable while we update its price. Servers that already use it keep working.`;
}
