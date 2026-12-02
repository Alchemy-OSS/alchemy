import {
	AVAILABILITY_CACHE_MS,
	isPlanInStock,
	type PlanAvailabilityResponse,
} from "@alchemy/shared/availability";
import {
	isOvhLocation,
	OVH_REGIONS,
	type OvhLocationId,
	ovhFlavorsFor,
	ovhLocationsFor,
} from "@alchemy/shared/ovh";
import {
	type LocationId,
	PLAN_LIST,
	type Plan,
} from "@alchemy/shared/plans";
import { openLocations, type ProviderSettings } from "@alchemy/shared/providers";

import type { OvhCloudApi } from "../provisioner/drivers/ovh/api";
import { createLogger, errorMessage } from "./logger";

const log = createLogger("plan-stock");

/** Live stock per plan and location (`deps.availability`). */
export interface PlanStockSource {
	availability(): Promise<PlanAvailabilityResponse>;
	/** v5 B3: a Hetzner CPX type for a capacity fallback wake, or null. */
	fallbackServerType(plan: Plan, location: LocationId): Promise<string | null>;
	inStock(planId: string, location: LocationId): Promise<boolean>;
}

/**
 * v8: OVH stock, read from the flavor list of each region the account can
 * use (`available` per flavor). A plan is in stock where its primary or
 * fallback flavor is. Cached like the Hetzner read; when OVH does not
 * answer the last good read is served, and before any good read nothing
 * is in stock (a create is refused instead of failing on OVH).
 */
export class OvhStock {
	private cache: { at: number; plans: Record<string, OvhLocationId[]> } | null =
		null;
	private readonly api: OvhCloudApi;
	private readonly locations: OvhLocationId[];
	private readonly now: () => number;

	constructor(input: {
		api: OvhCloudApi;
		endpoint: ProviderSettings["ovhEndpoint"];
		now?: () => number;
	}) {
		this.api = input.api;
		this.locations = input.endpoint ? ovhLocationsFor(input.endpoint) : [];
		this.now = input.now ?? Date.now;
	}

	async plans(): Promise<Record<string, OvhLocationId[]>> {
		if (this.cache && this.now() - this.cache.at < AVAILABILITY_CACHE_MS) {
			return this.cache.plans;
		}
		try {
			const plans = await this.read();
			this.cache = { at: this.now(), plans };
			return plans;
		} catch (error) {
			log.warn("OVH stock read failed", { error: errorMessage(error) });
			return this.cache?.plans ?? {};
		}
	}

	private async read(): Promise<Record<string, OvhLocationId[]>> {
		const result: Record<string, OvhLocationId[]> = {};
		for (const location of this.locations) {
			// biome-ignore lint/performance/noAwaitInLoops: a few regions, read one at a time
			const flavors = await this.api.listFlavors(OVH_REGIONS[location].region);
			const inStock = new Set(
				flavors
					.filter((flavor) => flavor.available && flavor.osType === "linux")
					.map((flavor) => flavor.name)
			);
			for (const plan of PLAN_LIST) {
				if (ovhFlavorsFor(plan.id).some((name) => inStock.has(name))) {
					result[plan.id] = [...(result[plan.id] ?? []), location];
				}
			}
		}
		return result;
	}
}

/**
 * Stock of every provider: Hetzner locations from the Hetzner read, OVH
 * locations from {@link OvhStock}, plus the open locations (v8).
 */
export class ProviderStock implements PlanStockSource {
	private readonly hetzner: PlanStockSource;
	private readonly ovh: OvhStock | null;
	private readonly providers: ProviderSettings;

	constructor(input: {
		hetzner: PlanStockSource;
		ovh: OvhStock | null;
		providers: ProviderSettings;
	}) {
		this.hetzner = input.hetzner;
		this.ovh = input.ovh;
		this.providers = input.providers;
	}

	async availability(): Promise<PlanAvailabilityResponse> {
		const base = await this.hetzner.availability();
		const ovh = this.ovh ? await this.ovh.plans() : {};
		const plans: Record<string, LocationId[]> = { ...base.plans };
		for (const [planId, locations] of Object.entries(ovh)) {
			plans[planId] = [...(plans[planId] ?? []), ...locations];
		}
		return { ...base, openLocations: openLocations(this.providers), plans };
	}

	fallbackServerType(plan: Plan, location: LocationId): Promise<string | null> {
		// The OVH driver picks its own fallback flavor (`OVH_PLAN_FLAVORS`).
		return isOvhLocation(location)
			? Promise.resolve(null)
			: this.hetzner.fallbackServerType(plan, location);
	}

	async inStock(planId: string, location: LocationId): Promise<boolean> {
		if (!isOvhLocation(location)) {
			return this.hetzner.inStock(planId, location);
		}
		return isPlanInStock({ plans: this.ovh ? await this.ovh.plans() : {} }, planId, location);
	}
}
