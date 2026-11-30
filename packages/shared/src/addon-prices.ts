/**
 * Every price and limit of the add-ons, in one place (add-ons wave,
 * decision 1). No other file holds an add-on price: the catalog
 * (`./addon-catalog`), the billing code and the panel read this table.
 *
 * Prices are in US cents. 1 credit is 1 US cent, so the credit price of an
 * add-on is the same number as its cents price (see {@link addonCredits}).
 *
 * Every number the owner has not decided yet is marked
 * `// PLACEHOLDER: owner decides`. The two existing prices (Static IP and
 * extra storage) are the prices in production and are not placeholders.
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
export const ADDON_CREDITS_GRACE_DAYS = 7; // PLACEHOLDER: owner decides

/**
 * The price table, keyed by add-on id (the fixed ids of the add-ons wave).
 * Keys are sorted by name (the formatter's rule); the catalog
 * (`./addon-catalog`) decides the display order.
 */
export const ADDON_PRICES = {
	"backup-storage": {
		limits: {
			maxGbPerServer: 1000, // PLACEHOLDER: owner decides
		},
		monthlyCents: 5, // PLACEHOLDER: owner decides
		unit: "gb",
	},
	"database-mysql": {
		limits: {
			maxPerServer: 5, // PLACEHOLDER: owner decides
		},
		monthlyCents: 199, // PLACEHOLDER: owner decides
		unit: "database",
	},
	"database-postgres": {
		limits: {
			maxPerServer: 5, // PLACEHOLDER: owner decides
		},
		monthlyCents: 199, // PLACEHOLDER: owner decides
		unit: "database",
	},
	"database-redis": {
		limits: {
			maxPerServer: 1, // PLACEHOLDER: owner decides
			memoryMb: 256, // PLACEHOLDER: owner decides
		},
		monthlyCents: 149, // PLACEHOLDER: owner decides
		unit: "instance",
	},
	"discord-bot": {
		limits: {
			cpuPercent: 25, // PLACEHOLDER: owner decides
			maxPerServer: 1, // PLACEHOLDER: owner decides
			memoryMb: 256, // PLACEHOLDER: owner decides
		},
		monthlyCents: 299, // PLACEHOLDER: owner decides
		unit: "bot",
	},
	"extra-storage": {
		// Existing price, not a placeholder (Hetzner Volumes cost about 6.3
		// cents per GB a month).
		monthlyCents: 10,
		unit: "gb",
	},
	"priority-support": {
		limits: {
			firstReplyHours: 8, // PLACEHOLDER: owner decides
		},
		monthlyCents: 999, // PLACEHOLDER: owner decides
	},
	"static-ip": {
		// Existing price (v5 B2), not a placeholder.
		hourlyCents: 0.7,
		monthlyCents: 499,
	},
	"voice-mumble": {
		limits: {
			maxPerServer: 1, // PLACEHOLDER: owner decides
			slots: 25, // PLACEHOLDER: owner decides
		},
		monthlyCents: 199, // PLACEHOLDER: owner decides
		unit: "voice-server",
	},
	website: {
		limits: {
			maxPerServer: 1, // PLACEHOLDER: owner decides
			storageMb: 1024, // PLACEHOLDER: owner decides
			trafficGbPerMonth: 100, // PLACEHOLDER: owner decides
		},
		monthlyCents: 299, // PLACEHOLDER: owner decides
		unit: "site",
	},
} as const satisfies Record<string, AddonPrice>;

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
