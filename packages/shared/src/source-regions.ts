import type { LocationId } from "./locations";

/** Steam master server region codes (`sv_region`), shared by the Source games. */
export const SOURCE_REGIONS = ["0", "1", "2", "3", "4", "5", "6", "7", "255"];

/** What each Steam region code means, shown instead of the bare number. */
export const SOURCE_REGION_LABELS: Record<string, string> = {
	"0": "US East",
	"1": "US West",
	"2": "South America",
	"3": "Europe",
	"4": "Asia",
	"5": "Australia",
	"6": "Middle East",
	"7": "Africa",
	"255": "World",
};

export const SOURCE_REGION_DESCRIPTION =
	"Where the server is listed in the Steam server browser.";

/**
 * The fields every Source game's region variable shares: a menu of named
 * regions whose stored value stays the Steam code.
 */
export const SOURCE_REGION_FIELDS = {
	description: SOURCE_REGION_DESCRIPTION,
	label: "Region",
	optionLabels: SOURCE_REGION_LABELS,
	options: SOURCE_REGIONS,
	type: "enum" as const,
};

/** "World": a game listed everywhere keeps it whatever the location. */
export const SOURCE_REGION_WORLD = "255";

/**
 * #98: the Steam region nearest each location, so a server in Hong Kong is
 * listed under Asia instead of the game's Europe default.
 */
const SOURCE_REGION_BY_LOCATION: Record<LocationId, string> = {
	ash: "0",
	australiaeast: "5",
	centralindia: "4",
	eastasia: "4",
	eastus: "0",
	fsn1: "3",
	hel1: "3",
	hil: "1",
	indonesiacentral: "4",
	japaneast: "4",
	malaysiawest: "4",
	nbg1: "3",
	northcentralus: "0",
	sin: "4",
	southeastasia: "4",
	swedencentral: "3",
	westeurope: "3",
	westus2: "1",
};

/** The Steam region code nearest a location (none before one is chosen). */
export function sourceRegionFor(
	location: LocationId | null | undefined
): string | undefined {
	return location ? SOURCE_REGION_BY_LOCATION[location] : undefined;
}

/** Whether a game variable is a Steam listing region menu. */
export function isSourceRegionVariable(variable: {
	options?: readonly string[];
}): boolean {
	const { options } = variable;
	return (
		options?.length === SOURCE_REGIONS.length &&
		SOURCE_REGIONS.every((code, i) => options[i] === code)
	);
}

/**
 * #98: move the Steam listing region along with the server's location while
 * the person has not picked one of their own (the value is still the game's
 * default or the previous location's region). Games listed worldwide keep
 * "World". Returns the same object when nothing changes.
 */
export function followSourceRegion(
	variables: readonly {
		default: string;
		key: string;
		options?: readonly string[];
	}[],
	values: Record<string, string>,
	from: LocationId | null,
	to: LocationId | null
): Record<string, string> {
	let next = values;
	for (const variable of variables) {
		if (
			!isSourceRegionVariable(variable) ||
			variable.default === SOURCE_REGION_WORLD
		) {
			continue;
		}
		const current = values[variable.key];
		const untouched =
			current === undefined ||
			current === variable.default ||
			current === sourceRegionFor(from);
		const wanted = sourceRegionFor(to) ?? variable.default;
		if (untouched && current !== wanted) {
			next = { ...next, [variable.key]: wanted };
		}
	}
	return next;
}
