import { z } from "zod";

import {
	ACCOUNT_ADDON_METERS,
	PLAN_ADDON_METERS,
	RESOURCE_ADDON_METER_STATES,
	SERVER_ADDON_METERS,
} from "./addon-meters";
import {
	ADDON_PRICES,
	addonHourlyCents,
	addonPrice,
	EXTRA_MEMORY_PRICE,
} from "./addon-prices";

/** Meter state of extra memory, a plan add-on (`./plan-addons`). */
const EXTRA_MEMORY_METER_STATE = PLAN_ADDON_METERS[0].meterState;

/**
 * Server add-ons: optional extras a server owner switches on and pays for
 * with the server. Each add-on is one catalog entry here plus one handler
 * in the API server (`apps/server/src/addons/`); usage metering, the
 * subscription checkout and the panel read this catalog, so a new add-on
 * needs no new billing code.
 *
 * The first and only entry is Static IP + wake-on-connect (v5 B2): the
 * Floating IPv4 that keeps one address across sleep, wake and plan changes,
 * and lets players wake a sleeping server by joining. Without it the stack
 * runs with `GS_STABLE_IP=false` and `autoWake` cannot be turned on.
 *
 * Extra storage is the second: a data disk larger than the plan includes,
 * kept when the server moves to a smaller plan and billed per GB (see
 * `./extra-storage`). It follows the plan; the owner does not switch it.
 *
 * Prices come from the one price file (`./addon-prices`). The full catalog
 * of every add-on, including those still being built, is
 * `./addon-catalog`; this list keeps the add-ons switched and billed
 * through the handlers today.
 */

export const ADDON_IDS = ["static-ip", "extra-storage"] as const;
export const AddonIdSchema = z.enum(ADDON_IDS);
export type AddonId = z.infer<typeof AddonIdSchema>;

/** Where an add-on is never offered. */
export type AddonExclusion = "trial";

export interface AddonDefinition {
	/** One plain sentence for the panel. */
	description: string;
	id: AddonId;
	/**
	 * Usage billing: `metadata.state` of the `gameserver.runtime` Polar
	 * event, metered for every minute the add-on is on (running or asleep).
	 * Existing Polar meters filter on it: never rename.
	 */
	meterState: string;
	name: string;
	/** Servers it is never offered on (a free trial server never gets one). */
	notOfferedOn: readonly AddonExclusion[];
	/**
	 * Permission needed to switch it, on top of `settings` (it changes what
	 * the owner pays).
	 */
	permission: "billing";
	/** Subscription billing: `POLAR_PRODUCTS` key of its own Polar product. */
	polarSlug: string;
	/** Usage billing price per hour, in USD cents (per {@link unit} when set). */
	priceHourlyCents: number;
	/** Price per month, in USD cents (per {@link unit} when set). */
	priceMonthlyCents: number;
	/**
	 * Sold by quantity: prices are per unit ("gb": per GB of extra
	 * storage). Absent for add-ons that are simply on or off.
	 */
	unit?: "gb";
}

const STATIC_IP = {
	description:
		"Keeps the same IP address while the server sleeps and lets players wake it just by joining.",
	id: "static-ip",
	meterState: "static_ip",
	name: "Static IP + wake-on-connect",
	notOfferedOn: ["trial"],
	permission: "billing",
	polarSlug: "static-ip",
	// Prices live in `./addon-prices` (the one price file).
	priceHourlyCents: addonHourlyCents(ADDON_PRICES["static-ip"]),
	priceMonthlyCents: ADDON_PRICES["static-ip"].monthlyCents,
} as const satisfies AddonDefinition;

/**
 * Extra storage price per GB a month, in USD cents, from the one price
 * file (`./addon-prices`); the hourly price is it spread over 730 hours.
 */
const EXTRA_STORAGE_GB_MONTHLY_CENTS =
	ADDON_PRICES["extra-storage"].monthlyCents;

const EXTRA_STORAGE = {
	description:
		"Keeps a data disk larger than your plan includes, so you can move to a smaller plan without losing any data.",
	id: "extra-storage",
	meterState: "extra_storage",
	name: "Extra storage",
	notOfferedOn: ["trial"],
	permission: "billing",
	// Key of a future per-GB Polar product (`POLAR_PRODUCTS`); not used yet:
	// extra storage is not sold with subscription billing.
	polarSlug: "extra-storage",
	priceHourlyCents: addonHourlyCents(ADDON_PRICES["extra-storage"]),
	priceMonthlyCents: EXTRA_STORAGE_GB_MONTHLY_CENTS,
	unit: "gb",
} as const satisfies AddonDefinition;

/** Every add-on, in display order. */
export const ADDONS: readonly AddonDefinition[] = [STATIC_IP, EXTRA_STORAGE];

/**
 * Usage meter states of the add-ons (a tuple, for `UsageMeterStateSchema`):
 * the handler add-ons, then every add-on paid with the plan that has no
 * handler (`./addon-meters`).
 */
export const ADDON_METER_STATES = [
	STATIC_IP.meterState,
	EXTRA_STORAGE.meterState,
	...RESOURCE_ADDON_METER_STATES,
] as const;

export function getAddon(id: string): AddonDefinition | undefined {
	return ADDONS.find((addon) => addon.id === id);
}

/** The add-on billed under a usage meter state, if any. */
export function addonForMeterState(state: string): AddonDefinition | undefined {
	return ADDONS.find((addon) => addon.meterState === state);
}

/**
 * Usage price per hour in cents (per unit) of an add-on meter state: a
 * handler add-on's own price, else the price file's hourly price of the
 * add-on metered under it (`./addon-meters`); 0 for an unknown state.
 */
export function addonMeterHourlyCents(state: string): number {
	const handled = addonForMeterState(state);
	if (handled) {
		return handled.priceHourlyCents;
	}
	if (state === EXTRA_MEMORY_METER_STATE) {
		return addonHourlyCents(EXTRA_MEMORY_PRICE);
	}
	const meter = [...SERVER_ADDON_METERS, ...ACCOUNT_ADDON_METERS].find(
		(entry) => entry.meterState === state
	);
	const price = meter ? addonPrice(meter.id) : undefined;
	return price ? addonHourlyCents(price) : 0;
}

/**
 * v5 B2: the Static IP add-on, read from the catalog. Subscription mode
 * bills `priceMonthlyCents` through its own Polar product (`polarSlug`);
 * usage mode bills `priceHourlyCents` for every hour the server exists with
 * the add-on on (running or asleep; meter state `static_ip`). The prices
 * follow the installed price book (`installPriceBook`), so they are plain
 * numbers, not the seed's literals.
 */
export const STATIC_IP_ADDON: Pick<
	AddonDefinition,
	"name" | "polarSlug" | "priceHourlyCents" | "priceMonthlyCents"
> & { readonly id: typeof STATIC_IP.id } = {
	id: STATIC_IP.id,
	name: STATIC_IP.name,
	polarSlug: STATIC_IP.polarSlug,
	priceHourlyCents: STATIC_IP.priceHourlyCents,
	priceMonthlyCents: STATIC_IP.priceMonthlyCents,
};

/**
 * Extra storage: GB of data disk above what the server's plan includes,
 * kept on a move to a smaller plan. Usage billing meters GB-minutes under
 * `extra_storage` ({@link priceHourlyCents} per GB hour); prices per GB.
 */
export const EXTRA_STORAGE_ADDON: AddonDefinition & {
	id: "extra-storage";
	unit: "gb";
} = EXTRA_STORAGE;

/**
 * `ServerAddonDto.unavailableReason` (and the `reason` detail of the 409
 * `addon_plan_type_unavailable`): the server's kind of billing cannot
 * carry an add-on paid with the plan (subscription billing: Polar bills a
 * meter per customer, not per subscription, see `plan-billing.ts` in the
 * API server). Clients leave such an add-on out.
 */
export const ADDON_UNAVAILABLE_PLAN_TYPE = "plan_type";

/**
 * `GameServerDto.addons[]`: one add-on of a server. `id` is a plain string
 * so clients that do not know a newer add-on still parse the answer.
 */
export const ServerAddonDtoSchema = z.object({
	/** The caller may switch it on here (platform offers it, not a trial server). */
	available: z.boolean(),
	/**
	 * Extra storage only (optional, new): the server's data disk in GB, so a
	 * client can show what a smaller plan would add before the change.
	 */
	dataDiskGb: z.number().int().min(0).optional(),
	id: z.string(),
	on: z.boolean(),
	/** Chosen at create, its own checkout is still unpaid (subscription billing). */
	pending: z.boolean(),
	/**
	 * Add-ons sold by quantity (optional, new): how many units are billed
	 * now (extra storage: GB). Absent for on/off add-ons.
	 */
	quantity: z.number().int().min(0).optional(),
	/**
	 * Why it cannot be added here when `available` is false (optional,
	 * new): {@link ADDON_UNAVAILABLE_PLAN_TYPE} when the server's kind of
	 * billing cannot carry the add-on (subscription billing). A plain
	 * string so older clients parse newer reasons.
	 */
	unavailableReason: z.string().optional(),
});
export type ServerAddonDto = z.infer<typeof ServerAddonDtoSchema>;

/** `CatalogResponse.addons[]`: a catalog entry and whether the platform offers it. */
export const CatalogAddonDtoSchema = z.object({
	description: z.string(),
	id: z.string(),
	name: z.string(),
	notOfferedOn: z.array(z.string()),
	/** False when the platform cannot sell it right now. */
	offered: z.boolean(),
	permission: z.string(),
	priceHourlyCents: z.number(),
	priceMonthlyCents: z.number(),
	/** Prices are per unit ("gb"); absent for on/off add-ons (optional, new). */
	unit: z.string().optional(),
});
export type CatalogAddonDto = z.infer<typeof CatalogAddonDtoSchema>;

/**
 * Whether an add-on may be offered on a server by the catalog's own rules
 * (`notOfferedOn`); whether the platform sells it is checked separately.
 */
export function addonOfferedOnServer(
	addon: Pick<AddonDefinition, "notOfferedOn">,
	server: { trial: boolean }
): boolean {
	return !(addon.notOfferedOn.includes("trial") && server.trial);
}
