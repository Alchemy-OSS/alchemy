import {
	ADDON_CATEGORIES,
	type AddonCatalogEntryDto,
	addonCatalogEntryDto,
	isAddonReleased,
	payWithReleased,
	RELEASED_ADDON_CATALOG,
} from "@alchemy/shared/addon-catalog";
import {
	ADDON_UNAVAILABLE_PLAN_TYPE,
	type CatalogAddonDto,
	type ServerAddonDto,
} from "@alchemy/shared/addons";
import type { CatalogFeatures } from "@alchemy/shared/api";
import { formatCents } from "@alchemy/shared/plans";

/**
 * Pure logic of the server's Add-ons page: which catalog entries to show,
 * grouped by category, with their price text, state and button. Only
 * released add-ons are shown (`@alchemy/shared/release`).
 */

/** What a person sees on an entry. */
export type AddonViewState =
	| "included"
	| "off"
	| "on"
	/**
	 * The server's kind of billing cannot carry it (subscription billing):
	 * the entry is left out for this server ({@link visibleAddonEntries}).
	 */
	| "plan-type"
	| "unavailable";

const STATE_LABELS: Record<Exclude<AddonViewState, "plan-type">, string> = {
	included: "Included",
	off: "Off",
	on: "On",
	unavailable: "Not available",
};

export function addonStateLabel(
	state: Exclude<AddonViewState, "plan-type">
): string {
	return STATE_LABELS[state];
}

/**
 * The released catalog entries to show: the API's `addonCatalog` when it
 * sends one, else (older APIs) the catalog built into this client, with
 * "offered" taken from the older `addons` list and the platform features.
 * An entry this client does not count as released is never shown, even
 * when an older API lists it.
 */
export function addonCatalogEntries(catalog: {
	addonCatalog?: AddonCatalogEntryDto[];
	addons?: CatalogAddonDto[];
	features?: Pick<CatalogFeatures, "offsiteBackups" | "vanityDomains">;
}): AddonCatalogEntryDto[] {
	if (catalog.addonCatalog) {
		return catalog.addonCatalog.filter((entry) => isAddonReleased(entry.id));
	}
	return RELEASED_ADDON_CATALOG.map((entry) => {
		let offered = catalog.addons?.find(
			(addon) => addon.id === entry.id
		)?.offered;
		if (entry.id === "server-address" || entry.id === "custom-domain") {
			offered = catalog.features?.vanityDomains;
		} else if (entry.id === "offsite-backup-copies") {
			offered = catalog.features?.offsiteBackups;
		}
		return addonCatalogEntryDto(entry, offered === true);
	});
}

/**
 * The state of an entry for one server. The server's own answer
 * (`GameServerDto.addons`) wins when it lists the add-on; otherwise the
 * catalog's "offered" decides between Off and Not available. An add-on
 * the server's kind of billing cannot carry is "plan-type", which
 * {@link visibleAddonEntries} leaves out.
 */
export function addonViewState(
	entry: AddonCatalogEntryDto,
	server: {
		addons?: ServerAddonDto[];
		trial?: unknown;
	}
): AddonViewState {
	if (entry.included) {
		return entry.offered ? "included" : "unavailable";
	}
	const own = server.addons?.find((addon) => addon.id === entry.id);
	if (own?.on) {
		return "on";
	}
	const trial = Boolean(server.trial);
	if (trial && entry.notOfferedOn.includes("trial")) {
		return "unavailable";
	}
	if (own?.available) {
		return "off";
	}
	if (own) {
		return own.unavailableReason === ADDON_UNAVAILABLE_PLAN_TYPE
			? "plan-type"
			: "unavailable";
	}
	return entry.offered ? "off" : "unavailable";
}

const UNIT_WORDS: Record<string, string> = {
	bot: "bot",
	database: "database",
	gb: "GB",
	instance: "instance",
	site: "site",
	"voice-server": "voice server",
};

/** " per GB", " per database"; empty for on/off add-ons. */
function perUnit(unit: string | undefined): string {
	if (!unit) {
		return "";
	}
	return ` per ${UNIT_WORDS[unit] ?? unit}`;
}

/** "$1.99 a month per database"; null for included entries. */
export function addonPriceText(entry: AddonCatalogEntryDto): string | null {
	if (entry.included || entry.priceMonthlyCents === undefined) {
		return null;
	}
	return `${formatCents(entry.priceMonthlyCents)} a month${perUnit(entry.unit)}`;
}

/** "199 credits a month per database"; null for included entries. */
export function addonCreditsText(entry: AddonCatalogEntryDto): string | null {
	if (
		entry.included ||
		entry.creditsMonthly === undefined ||
		!(payWithReleased("credits") && entry.payWith.includes("credits"))
	) {
		return null;
	}
	const credits = entry.creditsMonthly;
	const word = credits === 1 ? "credit" : "credits";
	return `${credits.toLocaleString("en-US")} ${word} a month${perUnit(entry.unit)}`;
}

/** An entry with its state for one server. */
export interface AddonEntryView {
	entry: AddonCatalogEntryDto;
	state: Exclude<AddonViewState, "plan-type">;
}

/**
 * The entries a server's Add-ons page lists, with their state. Left out,
 * never shown as a dead entry: an add-on the server's kind of billing
 * cannot carry, and an included service the platform has not set up.
 */
export function visibleAddonEntries(
	entries: readonly AddonCatalogEntryDto[],
	server: Parameters<typeof addonViewState>[1]
): AddonEntryView[] {
	return entries.flatMap((entry) => {
		const state = addonViewState(entry, server);
		const hidden =
			state === "plan-type" || (entry.included && state === "unavailable");
		return hidden ? [] : [{ entry, state }];
	});
}

export interface AddonCategoryGroup {
	category: string;
	entries: AddonCatalogEntryDto[];
}

/**
 * Entries grouped by category in the catalog's category order; categories
 * this client does not know follow, in the order they first appear.
 * Entries keep the catalog order inside a group.
 */
export function groupAddonsByCategory(
	entries: readonly AddonCatalogEntryDto[]
): AddonCategoryGroup[] {
	const groups = new Map<string, AddonCatalogEntryDto[]>();
	for (const category of ADDON_CATEGORIES) {
		groups.set(category, []);
	}
	for (const entry of entries) {
		const group = groups.get(entry.category);
		if (group) {
			group.push(entry);
		} else {
			groups.set(entry.category, [entry]);
		}
	}
	return [...groups.entries()]
		.filter(([, items]) => items.length > 0)
		.map(([category, items]) => ({ category, entries: items }));
}

/** Where the entry's button goes; null when it has no page. */
export function addonHref(
	entry: Pick<AddonCatalogEntryDto, "page">,
	basePath: string
): string | null {
	const { page } = entry;
	if (!page) {
		return null;
	}
	if (page.area === "account") {
		return page.path;
	}
	return page.path ? `${basePath}/${page.path}` : basePath;
}

/** Label of the entry's button; null when there is nothing to open. */
export function addonActionLabel(state: AddonViewState): string | null {
	switch (state) {
		case "on":
		case "included":
			return "Manage";
		case "off":
			return "Add";
		default:
			return null;
	}
}
