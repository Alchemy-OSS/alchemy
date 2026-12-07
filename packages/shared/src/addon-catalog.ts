import { z } from "zod";

import {
	type AddonPrice,
	addonCredits,
	addonHourlyCents,
	addonPrice,
} from "./addon-prices";
import { type AddonExclusion, getAddon } from "./addons";

/**
 * The add-on catalog: everything a server or an account can add, in the
 * owner's order, plus what every server already includes (shown, never
 * sold). Prices come from `./addon-prices`, never from here.
 *
 * `./addons` keeps the two add-ons that are switched and billed through
 * the add-on handlers today (Static IP and extra storage). This catalog
 * lists those two as well and every add-on still being built, which start
 * as "planned". `status` is the one switch that releases an add-on: a
 * planned entry is never listed, priced or named to customers (catalog
 * answer, server answers, OpenAPI document, web app, docs) and its API
 * routes are not mounted, so they answer 404 like an unknown route.
 *
 * The ids of the sold add-ons are fixed (billing meters filter on them):
 * never rename one.
 */

/** Fixed ids of the sold add-ons, in the owner's order (add-ons wave table). */
export const CATALOG_ADDON_IDS = [
	"static-ip",
	"extra-storage",
	"database-mysql",
	"database-postgres",
	"database-redis",
	"website",
	"backup-storage",
	"discord-bot",
	"voice-mumble",
	"priority-support",
] as const;
export type CatalogAddonId = (typeof CATALOG_ADDON_IDS)[number];

/** Ids of what every server includes (listed, never sold). */
export const INCLUDED_FEATURE_IDS = [
	"server-address",
	"custom-domain",
	"offsite-backup-copies",
] as const;
export type IncludedFeatureId = (typeof INCLUDED_FEATURE_IDS)[number];

/** Groups of the catalog page, in display order. */
export const ADDON_CATEGORIES = [
	"Data",
	"Community",
	"Network",
	"Storage",
	"Backups",
	"Support",
] as const;
export type AddonCategory = (typeof ADDON_CATEGORIES)[number];

/**
 * - "switch": on or off.
 * - "quantity": sold by a unit (GB).
 * - "resource": the owner creates one or more things (databases).
 */
export type AddonKind = "quantity" | "resource" | "switch";

/** "planned" entries are hidden everywhere and cannot be bought. */
export type AddonStatus = "available" | "planned";

/**
 * How an add-on can be paid: with the plan (the server's subscription or
 * usage billing) or from the account's credits.
 */
export const AddonPayWithSchema = z.enum(["plan", "credits"]);
export type AddonPayWith = z.infer<typeof AddonPayWithSchema>;

/**
 * Release status of each way to pay, the one switch for paying with
 * credits: "planned" while no wallet adapter is connected to add-on
 * payments, so no answer or page offers credits and the credits routes are
 * not mounted.
 */
export const PAY_WITH_STATUS: Readonly<Record<AddonPayWith, AddonStatus>> = {
	credits: "planned",
	plan: "available",
};

/** Whether a way to pay is offered at all ({@link PAY_WITH_STATUS}). */
export function payWithReleased(mode: AddonPayWith): boolean {
	return PAY_WITH_STATUS[mode] === "available";
}

/** The released ways of a list, in its order. */
export function releasedPayWith(
	modes: readonly AddonPayWith[]
): AddonPayWith[] {
	return modes.filter(payWithReleased);
}

/** Where the add-on is managed in the panel. */
export interface AddonPage {
	/**
	 * "server": a path under the server's panel (`/servers/<id>/<path>`);
	 * "account": a path of the account pages.
	 */
	area: "account" | "server";
	path: string;
}

export interface AddonCatalogEntry {
	category: AddonCategory;
	/** One plain sentence. */
	description: string;
	/**
	 * Docs page under `/docs` when it exists; null while the add-on's own
	 * page is still being written.
	 */
	docsPath: string | null;
	id: CatalogAddonId | IncludedFeatureId;
	/** Included with every server: shown, never sold, has no price. */
	included: boolean;
	kind: AddonKind;
	name: string;
	/** Servers it is never offered on (never on a trial server). */
	notOfferedOn: readonly AddonExclusion[];
	/** Where it is managed in the panel; null when it has no page yet. */
	page: AddonPage | null;
	/** Empty for included entries. */
	payWith: readonly AddonPayWith[];
	scope: "account" | "server";
	status: AddonStatus;
}

const BOTH_WAYS: readonly AddonPayWith[] = ["plan", "credits"];
const NOT_ON_TRIAL: readonly AddonExclusion[] = ["trial"];

function sentenceOf(id: "extra-storage" | "static-ip"): string {
	const addon = getAddon(id);
	if (!addon) {
		throw new Error(`The add-on list has no "${id}" entry`);
	}
	return addon.description;
}

/** Every catalog entry, sold add-ons in the owner's order, then what is included. */
export const ADDON_CATALOG: readonly AddonCatalogEntry[] = [
	{
		category: "Network",
		description: sentenceOf("static-ip"),
		docsPath: "/docs/static-ip",
		id: "static-ip",
		included: false,
		kind: "switch",
		name: "Static IP + wake-on-connect",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "settings#static-ip" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "available",
	},
	{
		category: "Storage",
		description: sentenceOf("extra-storage"),
		docsPath: null,
		id: "extra-storage",
		included: false,
		kind: "quantity",
		name: "Extra storage",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "settings#plan" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "available",
	},
	{
		category: "Data",
		description:
			"A MySQL (MariaDB) database next to your game, for plugins such as LuckPerms and CoreProtect.",
		docsPath: null,
		id: "database-mysql",
		included: false,
		kind: "resource",
		name: "MySQL database",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "databases" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Data",
		description:
			"A PostgreSQL database next to your game, for plugins and tools that need one.",
		docsPath: null,
		id: "database-postgres",
		included: false,
		kind: "resource",
		name: "PostgreSQL database",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "databases" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Data",
		description:
			"A small Redis store next to your game, for plugins that share fast data such as chat across servers.",
		docsPath: null,
		id: "database-redis",
		included: false,
		kind: "resource",
		name: "Redis",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "databases" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Community",
		description:
			"A simple website for your community, with pages you write in the panel and your own address.",
		docsPath: null,
		id: "website",
		included: false,
		kind: "resource",
		name: "Community website",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "website" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Backups",
		description:
			"More room for backups, with a copy of each one kept in a second location.",
		docsPath: null,
		id: "backup-storage",
		included: false,
		kind: "quantity",
		name: "Extra backup storage",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "backups" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Community",
		description:
			"Runs one Discord bot for your community next to your server, with its logs in the panel.",
		docsPath: null,
		id: "discord-bot",
		included: false,
		kind: "switch",
		name: "Discord bot",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "discord-bot" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Community",
		description:
			"A Mumble voice server for your players, on the same address as your game.",
		docsPath: null,
		id: "voice-mumble",
		included: false,
		kind: "switch",
		name: "Voice server (Mumble)",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "server", path: "voice" },
		payWith: BOTH_WAYS,
		scope: "server",
		status: "planned",
	},
	{
		category: "Support",
		description:
			"Your support requests are answered first, for every server on your account.",
		docsPath: null,
		id: "priority-support",
		included: false,
		kind: "switch",
		name: "Priority support",
		notOfferedOn: NOT_ON_TRIAL,
		page: { area: "account", path: "/account" },
		payWith: BOTH_WAYS,
		scope: "account",
		status: "planned",
	},
	{
		category: "Network",
		description:
			"A short, easy address for your server that keeps working when it sleeps, wakes or moves.",
		docsPath: "/docs/panel/domains",
		id: "server-address",
		included: true,
		kind: "switch",
		name: "Server address",
		notOfferedOn: [],
		page: { area: "server", path: "settings" },
		payWith: [],
		scope: "server",
		status: "available",
	},
	{
		category: "Network",
		description: "Point a domain name you own at your server.",
		docsPath: "/docs/panel/domains",
		id: "custom-domain",
		included: true,
		kind: "resource",
		name: "Your own domain",
		notOfferedOn: [],
		page: { area: "server", path: "settings" },
		payWith: [],
		scope: "server",
		status: "available",
	},
	{
		category: "Backups",
		description: "A copy of every backup is kept in a second location.",
		docsPath: "/docs/panel/backups",
		id: "offsite-backup-copies",
		included: true,
		kind: "switch",
		name: "Offsite backup copies",
		notOfferedOn: [],
		page: { area: "server", path: "backups" },
		payWith: [],
		scope: "server",
		status: "available",
	},
];

/** The catalog entry of an id, if any. */
export function getCatalogEntry(id: string): AddonCatalogEntry | undefined {
	return ADDON_CATALOG.find((entry) => entry.id === id);
}

/** Whether a catalog entry is released (status "available"); unknown ids: false. */
export function isAddonReleased(id: string): boolean {
	return getCatalogEntry(id)?.status === "available";
}

/** The released entries, in catalog order: all a customer may see. */
export const RELEASED_ADDON_CATALOG: readonly AddonCatalogEntry[] =
	ADDON_CATALOG.filter((entry) => entry.status === "available");

/** The price row of a sold entry (included entries have none). */
export function catalogEntryPrice(
	entry: Pick<AddonCatalogEntry, "id" | "included">
): AddonPrice | undefined {
	return entry.included ? undefined : addonPrice(entry.id);
}

/**
 * `CatalogResponse.addonCatalog[]` (optional, new): one catalog entry with
 * its price and whether the platform offers it now. Ids, categories and
 * kinds are plain strings so an older client parses a newer catalog.
 */
export const AddonCatalogEntryDtoSchema = z.object({
	category: z.string(),
	/** Credits a month (per unit); 1 credit is 1 US cent. Absent when included. */
	creditsMonthly: z.number().min(0).optional(),
	description: z.string(),
	docsPath: z.string().nullable(),
	id: z.string(),
	included: z.boolean(),
	kind: z.string(),
	/** Limits per server (or per account), named with their unit. */
	limits: z.record(z.string(), z.number()).optional(),
	name: z.string(),
	notOfferedOn: z.array(z.string()),
	/** The platform sells it (or, when included, provides it) now. */
	offered: z.boolean(),
	page: z
		.object({ area: z.enum(["account", "server"]), path: z.string() })
		.nullable(),
	payWith: z.array(z.string()),
	/** Price per hour in cents (per unit). Absent when included. */
	priceHourlyCents: z.number().min(0).optional(),
	/** Price a month in cents (per unit). Absent when included. */
	priceMonthlyCents: z.number().min(0).optional(),
	scope: z.string(),
	status: z.string(),
	/** Prices are per unit ("gb", "database"); absent for on/off add-ons. */
	unit: z.string().optional(),
});
export type AddonCatalogEntryDto = z.infer<typeof AddonCatalogEntryDtoSchema>;

/**
 * One entry as the catalog answer sends it. Ways to pay that are not
 * released are left out, and so is the credits price while credits are.
 */
export function addonCatalogEntryDto(
	entry: AddonCatalogEntry,
	offeredNow: boolean
): AddonCatalogEntryDto {
	const price = catalogEntryPrice(entry);
	const credits = payWithReleased("credits");
	return {
		category: entry.category,
		description: entry.description,
		docsPath: entry.docsPath,
		id: entry.id,
		included: entry.included,
		kind: entry.kind,
		name: entry.name,
		notOfferedOn: [...entry.notOfferedOn],
		offered: entry.status === "available" && offeredNow,
		page: entry.page ? { ...entry.page } : null,
		payWith: releasedPayWith(entry.payWith),
		scope: entry.scope,
		status: entry.status,
		...(price
			? {
					...(credits ? { creditsMonthly: addonCredits(price) } : {}),
					priceHourlyCents: addonHourlyCents(price),
					priceMonthlyCents: price.monthlyCents,
					...(price.limits ? { limits: { ...price.limits } } : {}),
					...(price.unit ? { unit: price.unit } : {}),
				}
			: {}),
	};
}
