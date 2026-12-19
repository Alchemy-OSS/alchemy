import {
	AZURE_SIZE_SPECS,
	azurePlanSize,
	azureServerDiskGb,
} from "./azure-sizes";
import {
	hetznerVolumeGb,
	locationPriceRatio,
	planOfferIn,
} from "./hetzner-offers";
import {
	BASE_PRICE_ZONE,
	isAzureLocation,
	isHetznerLocation,
	type LocationId,
	type PriceZone,
	type PriceZoneId,
} from "./locations";
import type { Plan, PlanPrices } from "./plans";
import { PLAN_PRICE_FIELDS, roundPriceUp } from "./price-book";

/**
 * Plans as sold in one location: that location's prices, server type,
 * specs and included traffic. The prices in `PLANS` (and the live price
 * book) are the Europe base; every other location multiplies them by
 * Hetzner's own price ratio for the plan's server there
 * (`locationPriceRatio`, per price), so the price watch, the repricer and billing
 * all follow a base price change without a second price table.
 */

/**
 * A plan's customer prices in a location: the running hourly price and
 * the monthly price are the base times the location's exact ratio for
 * that price (`locationPriceRatio`), rounded up (hourly to its 0.1 cent
 * step, monthly to the next x.99), so a zone is never sold below
 * Hetzner's own ratio. The asleep price does not scale: a hibernated
 * server costs only its Volume, which Hetzner prices the same everywhere.
 */
export function planPricesIn(plan: Plan, location: LocationId): PlanPrices {
	const hourlyRatio = locationPriceRatio(plan, location, "priceHourlyCents");
	const monthlyRatio = locationPriceRatio(plan, location, "priceMonthlyCents");
	if (hourlyRatio === 1 && monthlyRatio === 1) {
		return {
			priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
			priceHourlyCents: plan.priceHourlyCents,
			priceMonthlyCents: plan.priceMonthlyCents,
		};
	}
	return {
		priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
		priceHourlyCents: roundPriceUp(
			plan.priceHourlyCents * hourlyRatio,
			PLAN_PRICE_FIELDS.priceHourlyCents
		),
		priceMonthlyCents: roundPriceUp(
			plan.priceMonthlyCents * monthlyRatio,
			PLAN_PRICE_FIELDS.priceMonthlyCents
		),
	};
}

/**
 * The plan as sold in a location: that location's prices, server type,
 * vCPU, local disk, storage and included traffic (memory is the same
 * everywhere). In an Azure region the server type is the plan's Azure
 * size (`AZURE_PLAN_SIZES`) with its vCPU, and the disk its OS disk;
 * prices and traffic are the price zone's. In a Hetzner location the
 * storage is the Hetzner Volume size (`hetznerVolumeGb`, issue #100). Use
 * it wherever a price or spec is shown, checked or billed for one location.
 */
export function planInLocation(plan: Plan, location: LocationId): Plan {
	const offer = planOfferIn(plan, location);
	const prices = planPricesIn(plan, location);
	const size = isAzureLocation(location) ? azurePlanSize(plan) : null;
	const azureSpec = size ? AZURE_SIZE_SPECS[size] : undefined;
	if (size && azureSpec) {
		return {
			...plan,
			...prices,
			diskGb: azureServerDiskGb(plan.volumeGb),
			hetznerServerType: size,
			includedTrafficTb: offer.includedTrafficTb,
			vcpu: azureSpec.vcpu,
		};
	}
	return {
		...plan,
		...prices,
		diskGb: offer.diskGb,
		hetznerServerType: offer.serverType,
		includedTrafficTb: offer.includedTrafficTb,
		vcpu: offer.vcpu,
		volumeGb: isHetznerLocation(location)
			? hetznerVolumeGb(plan)
			: plan.volumeGb,
	};
}

// ---------------------------------------------------------------------------
// Price zones in Polar (plan products and the price watch catalog)
// ---------------------------------------------------------------------------

/** A representative location of a price zone (all of its locations cost the same). */
export function zoneLocation(zone: Pick<PriceZone, "locations">): LocationId {
	const [first] = zone.locations;
	if (!first) {
		throw new Error("A price zone has no location");
	}
	return first;
}

/**
 * The Polar catalog key of a plan's product in a price zone: `plan:spark`
 * in Europe (and for the usage product, which carries every zone's
 * meters), `plan:spark:sin` and `plan:spark:us` otherwise.
 */
export function planZoneKey(planId: string, zone: PriceZoneId): string {
	return zone === BASE_PRICE_ZONE ? `plan:${planId}` : `plan:${planId}:${zone}`;
}
