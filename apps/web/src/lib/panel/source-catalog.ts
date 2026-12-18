import type {
	CatalogKind,
	SourceCatalogItem,
} from "@alchemy/shared/source-mod-catalog";
import type { InstallSourcePluginResponse } from "@alchemy/shared/source-mods";
import { searchItems } from "@alchemy/shared/word-search";

/** The kind chips of the one-click list, in the order they are shown. */
export type CatalogFilter = "all" | CatalogKind;

const KIND_ORDER: readonly CatalogKind[] = [
	"plugin",
	"library",
	"extension",
	"configs",
];

export const CATALOG_FILTERS: readonly CatalogFilter[] = ["all", ...KIND_ORDER];

export const CATALOG_FILTER_LABELS: Record<CatalogFilter, string> = {
	all: "All",
	configs: "Configs",
	extension: "Extensions",
	library: "Libraries",
	plugin: "Plugins",
};

/** The filters worth a chip: "all" and each kind the list has. */
export function catalogFilters(
	items: readonly SourceCatalogItem[]
): CatalogFilter[] {
	const kinds = new Set(items.map((item) => item.kind));
	return CATALOG_FILTERS.filter(
		(filter) => filter === "all" || kinds.has(filter)
	);
}

/** Entries matching the search words (best first), then the kind. */
export function filterCatalog(
	items: readonly SourceCatalogItem[],
	query: string,
	kind: CatalogFilter
): SourceCatalogItem[] {
	const matching = searchItems(
		items,
		query,
		(item) => `${item.name} ${item.description}`
	);
	return kind === "all"
		? matching
		: matching.filter((item) => item.kind === kind);
}

export type CatalogAction = "install" | "reinstall" | "update";

export function catalogAction(item: SourceCatalogItem): CatalogAction {
	if (item.installedVersion === null) {
		return "install";
	}
	return item.installedVersion === item.version ? "reinstall" : "update";
}

export function catalogActionLabel(item: SourceCatalogItem): string {
	switch (catalogAction(item)) {
		case "install":
			return "Install";
		case "update":
			return `Update to ${item.version}`;
		default:
			return "Reinstall";
	}
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
	if (names.length <= 1) {
		return names[0] ?? "";
	}
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function namesOf(
	ids: readonly string[],
	catalog: readonly SourceCatalogItem[]
): string[] {
	return ids.map((id) => catalog.find((item) => item.id === id)?.name ?? id);
}

/**
 * What an entry needs, and which of those an install adds because they are
 * not on the server yet; null when it needs nothing.
 */
export function requiresLabel(
	item: SourceCatalogItem,
	catalog: readonly SourceCatalogItem[]
): string | null {
	if (item.requires.length === 0) {
		return null;
	}
	const missing = item.requires.filter(
		(id) =>
			(catalog.find((other) => other.id === id)?.installedVersion ?? null) ===
			null
	);
	const needs = joinNames(namesOf(item.requires, catalog));
	if (item.installedVersion !== null || missing.length === 0) {
		return `Needs ${needs}`;
	}
	if (missing.length === item.requires.length) {
		return `Also installs ${needs}, which it needs`;
	}
	return `Needs ${needs}; also installs ${joinNames(namesOf(missing, catalog))}`;
}

/** Names of installed entries that need `item`; it cannot be removed before them. */
export function neededBy(
	item: SourceCatalogItem,
	catalog: readonly SourceCatalogItem[]
): string[] {
	return catalog
		.filter(
			(other) =>
				other.installedVersion !== null && other.requires.includes(item.id)
		)
		.map((other) => other.name);
}

/** The toast after a catalog install. */
export function installedMessage(result: InstallSourcePluginResponse): string {
	const also =
		result.alsoInstalled.length > 0
			? ` with ${joinNames(result.alsoInstalled)}`
			: "";
	return `Installed ${result.name} ${result.version}${also}`;
}
