import { describe, expect, test } from "bun:test";

import { getGame } from "./games";
import { ALL_LOCATIONS } from "./locations";
import {
	followSourceRegion,
	isSourceRegionVariable,
	SOURCE_REGION_FIELDS,
	SOURCE_REGIONS,
	sourceRegionFor,
} from "./source-regions";

const region = (fallback: string) => ({
	...SOURCE_REGION_FIELDS,
	default: fallback,
	key: "SRCDS_REGION",
});

describe("#98 Steam listing region follows the location", () => {
	test("every location has a Steam region", () => {
		for (const location of ALL_LOCATIONS) {
			expect(SOURCE_REGIONS).toContain(sourceRegionFor(location) ?? "none");
		}
		expect(sourceRegionFor("eastasia")).toBe("4");
		expect(sourceRegionFor("australiaeast")).toBe("5");
		expect(sourceRegionFor("hel1")).toBe("3");
		expect(sourceRegionFor("westus2")).toBe("1");
		expect(sourceRegionFor(null)).toBeUndefined();
	});

	test("TF2's region is a Steam region menu", () => {
		const tf2 = getGame("tf2");
		const variable = tf2?.variables.find((v) => v.key === "SRCDS_REGION");
		expect(variable && isSourceRegionVariable(variable)).toBe(true);
		expect(isSourceRegionVariable({ options: ["a", "b"] })).toBe(false);
	});

	test("an untouched region moves with the location", () => {
		const vars = [region("3")];
		const hk = followSourceRegion(
			vars,
			{ SRCDS_REGION: "3" },
			null,
			"eastasia"
		);
		expect(hk.SRCDS_REGION).toBe("4");
		const sydney = followSourceRegion(vars, hk, "eastasia", "australiaeast");
		expect(sydney.SRCDS_REGION).toBe("5");
	});

	test("a region the person picked stays", () => {
		const vars = [region("3")];
		const picked = { SRCDS_REGION: "2" };
		expect(followSourceRegion(vars, picked, "eastasia", "japaneast")).toBe(
			picked
		);
	});

	test("a worldwide game keeps World and nothing changes without a region", () => {
		const world = { SRCDS_REGION: "255" };
		expect(followSourceRegion([region("255")], world, null, "eastasia")).toBe(
			world
		);
		const values = { OTHER: "x" };
		expect(
			followSourceRegion(
				[{ default: "x", key: "OTHER" }],
				values,
				null,
				"eastasia"
			)
		).toBe(values);
	});
});
