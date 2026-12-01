import { z } from "zod";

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
 */

export const ADDON_IDS = ["static-ip"] as const;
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
	/** Usage billing price per hour, in USD cents. */
	priceHourlyCents: number;
	/** Subscription billing price per month, in USD cents. */
	priceMonthlyCents: number;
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
	priceHourlyCents: 0.7,
	priceMonthlyCents: 499,
} as const satisfies AddonDefinition;

/** Every add-on, in display order. */
export const ADDONS: readonly AddonDefinition[] = [STATIC_IP];

/** Usage meter states of the add-ons (a tuple, for `UsageMeterStateSchema`). */
export const ADDON_METER_STATES = [STATIC_IP.meterState] as const;

export function getAddon(id: string): AddonDefinition | undefined {
	return ADDONS.find((addon) => addon.id === id);
}

/** The add-on billed under a usage meter state, if any. */
export function addonForMeterState(state: string): AddonDefinition | undefined {
	return ADDONS.find((addon) => addon.meterState === state);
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
 * `GameServerDto.addons[]`: one add-on of a server. `id` is a plain string
 * so clients that do not know a newer add-on still parse the answer.
 */
export const ServerAddonDtoSchema = z.object({
	/** The caller may switch it on here (platform offers it, not a trial server). */
	available: z.boolean(),
	id: z.string(),
	on: z.boolean(),
	/** Chosen at create, its own checkout is still unpaid (subscription billing). */
	pending: z.boolean(),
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
