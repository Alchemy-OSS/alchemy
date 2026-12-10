/**
 * Every price and limit of the add-ons, in one place (add-ons wave,
 * decision 1). No other file holds an add-on price: the catalog
 * (`./addon-catalog`), the billing code and the panel read this table.
 *
 * Prices are in US cents. 1 credit is 1 US cent, so the credit price of an
 * add-on is the same number as its cents price (see {@link addonCredits}).
 *
 * Each price and limit is our cost plus a margin; the comment on its line
 * says what it was costed on. Costs (2026-12, Helsinki, Hetzner's prices
 * times 1.19 for euros to dollars with a buffer): memory on a shared CPX
 * server about $4.39 per GB a month (cpx42, EUR 58.99 for 16 GB), one
 * vCPU about $8.77 a month (same server, 8 vCPU), a Volume $0.068 per GB
 * a month, object storage under 1 cent per GB a month, extra traffic
 * $0.0012 per GB. Payment fees take about 8% of a sale on top.
 *
 * This file imports nothing, so `./addons` (imported by `./plans`) can read
 * it without an import cycle.
 */

/**
 * Hours in a billing month, for hourly prices made from monthly ones.
 * Same value as `HOURS_PER_MONTH` in `./economics` (a test pins both).
 */
export const HOURS_IN_BILLING_MONTH = 730;

/**
 * What one unit of an add-on sold by quantity or by resource is:
 * - "gb": one GB a month (extra storage, backup storage)
 * - "database": one database
 * - "instance": one running instance (Redis)
 * - "site": one website
 * - "bot": one bot
 * - "voice-server": one voice server
 */
export type AddonPriceUnit =
	| "bot"
	| "database"
	| "gb"
	| "instance"
	| "site"
	| "voice-server";

export interface AddonPrice {
	/**
	 * Own price per hour in cents (per unit when {@link unit} is set). Absent:
	 * the hourly price is `monthlyCents / 730` (see {@link addonHourlyCents}).
	 */
	hourlyCents?: number;
	/**
	 * Limits the owner decides (per server, or per account for account
	 * add-ons). Keys are named in plain words with their unit, for example
	 * `maxPerServer`, `storageMb`, `slots`.
	 */
	limits?: Readonly<Record<string, number>>;
	/** Price a month in cents (per unit when {@link unit} is set). */
	monthlyCents: number;
	/** Sold per unit; absent for add-ons that are simply on or off. */
	unit?: AddonPriceUnit;
}

/**
 * Days a credit-paid add-on keeps its data after a renewal found too few
 * credits. The add-on shows "payment needed" during these days and is
 * removed after them.
 */
export const ADDON_CREDITS_GRACE_DAYS = 7; // keeping the data a week costs cents

/**
 * The price table, keyed by add-on id (the fixed ids of the add-ons wave).
 * Keys are sorted by name (the formatter's rule); the catalog
 * (`./addon-catalog`) decides the display order.
 */
export const ADDON_PRICES = {
	"backup-storage": {
		limits: {
			maxGbPerServer: 1000, // at most about $6 of object storage a month
		},
		monthlyCents: 5, // object storage under 1 cent per GB, so 80% or more margin
		unit: "gb",
	},
	"database-mysql": {
		limits: {
			maxPerServer: 5, // databases share one engine, so more cost no memory; 5 bounds backups
		},
		monthlyCents: 199, // the engine's 384 MB of memory costs $1.65 a month: 17% margin
		unit: "database",
	},
	"database-postgres": {
		limits: {
			maxPerServer: 5, // databases share one engine, so more cost no memory; 5 bounds backups
		},
		monthlyCents: 199, // the engine's 384 MB of memory costs $1.65 a month: 17% margin
		unit: "database",
	},
	"database-redis": {
		limits: {
			maxPerServer: 1, // one instance with one password
			memoryMb: 256, // enough for plugin caches; costs $1.10 a month
		},
		monthlyCents: 149, // 256 MB at $1.10 a month: 26% margin
		unit: "instance",
	},
	"discord-bot": {
		limits: {
			cpuPercent: 25, // a quarter vCPU, about $2.19 a month at most
			maxPerServer: 1, // one bot per server
			memoryMb: 256, // enough for a Node or Python bot
		},
		monthlyCents: 399, // 256 MB ($1.10) and a quarter vCPU ($2.19) at full load: 17% margin
		unit: "bot",
	},
	"extra-storage": {
		// Existing price, not a placeholder (Hetzner Volumes cost about 6.3
		// cents per GB a month).
		monthlyCents: 10,
		unit: "gb",
	},
	"priority-support": {
		// Requests are answered first; no reply time is promised.
		monthlyCents: 999, // about 10 minutes of staff time a month
	},
	"static-ip": {
		// Existing price (v5 B2), not a placeholder.
		hourlyCents: 0.7,
		monthlyCents: 499,
	},
	"voice-mumble": {
		limits: {
			maxPerServer: 1, // one voice server per game server
			slots: 25, // 25 voice users use about 2 Mbit/s, covered by included traffic
		},
		monthlyCents: 199, // about 64 MB ($0.28) and traffic Hetzner includes: margin covers support
		unit: "voice-server",
	},
	website: {
		limits: {
			maxPerServer: 1, // one site per server
			storageMb: 1024, // 1 GB on the Volume costs $0.07 a month
			trafficGbPerMonth: 100, // 100 GB of traffic costs at most $0.12 a month
		},
		monthlyCents: 299, // about $0.75 of memory, storage and traffic: margin covers support
		unit: "site",
	},
} as const satisfies Record<string, AddonPrice>;

/**
 * Extra memory, a plan add-on (`./plan-addons`): sold per GB a month on a
 * server's plan; hourly billing charges monthly / 730 per GB and running
 * hour. Kept out of {@link ADDON_PRICES} because it is not in the add-ons
 * catalog: it belongs to the plan. US$5.49 is just above the per-GB price
 * of the 16 GB plan ($84.99, $5.31) and the 32 GB plan ($159.99, $5.00),
 * so a bigger plan stays the better deal.
 */
export const EXTRA_MEMORY_PRICE = {
	monthlyCents: 549, // memory costs about $4.39 per GB a month: 20% margin
	unit: "gb",
} as const satisfies AddonPrice;

/** Ids that have a price row. */
export type PricedAddonId = keyof typeof ADDON_PRICES;

/** The price row of an add-on id, if it has one. */
export function addonPrice(id: string): AddonPrice | undefined {
	return Object.hasOwn(ADDON_PRICES, id)
		? ADDON_PRICES[id as PricedAddonId]
		: undefined;
}

/**
 * Price per hour in cents (per unit): the row's own hourly price, else the
 * monthly price spread over 730 hours.
 */
export function addonHourlyCents(price: AddonPrice): number {
	return price.hourlyCents ?? price.monthlyCents / HOURS_IN_BILLING_MONTH;
}

/** Credits a month (per unit): 1 credit is 1 US cent. */
export function addonCredits(price: AddonPrice): number {
	return price.monthlyCents;
}
