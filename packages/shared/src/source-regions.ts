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
