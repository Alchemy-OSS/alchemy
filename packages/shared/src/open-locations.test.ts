import { afterEach, describe, expect, test } from "bun:test";

import { LAUNCH_LOCATIONS } from "./locations";
import {
	currentOpenLocations,
	defaultOpenLocation,
	installOpenLocations,
	isLocationOpen,
	OpenLocationsSchema,
	openLocationList,
	openLocationsFor,
	openPriceZones,
	parseOpenZones,
	type ZoneBilling,
	zoneClosedReason,
} from "./open-locations";

const PLAN_SLUGS = ["spark", "ember"];

const billing = (overrides: Partial<ZoneBilling> = {}): ZoneBilling => ({
	meteredZones: [],
	mode: "disabled",
	openZones: [],
	planSlugs: PLAN_SLUGS,
	products: {},
	...overrides,
});

afterEach(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

describe("OPEN_PRICE_ZONES", () => {
	test("parses a comma list, trims, lowercases and drops repeats", () => {
		expect(parseOpenZones(undefined)).toEqual([]);
		expect(parseOpenZones(null)).toEqual([]);
		expect(parseOpenZones("")).toEqual([]);
		expect(parseOpenZones(" US , sin,us,")).toEqual(["us", "sin"]);
		expect(parseOpenZones("eu")).toEqual(["eu"]);
	});

	test("an unknown zone throws, so a typo never keeps a zone shut silently", () => {
		expect(() => parseOpenZones("us,asia")).toThrow(
			'OPEN_PRICE_ZONES: unknown price zone "asia"'
		);
	});
});

describe("which zones are open", () => {
	test("Europe (Helsinki) is always open; nothing else unless listed", () => {
		expect(zoneClosedReason("eu", billing())).toBeNull();
		expect(zoneClosedReason("us", billing())).toBe(
			'price zone "us" is not in OPEN_PRICE_ZONES'
		);
		expect(openPriceZones(billing())).toEqual(["eu"]);
		expect(openLocationsFor(billing())).toEqual(["hel1"]);
	});

	test("with billing disabled the listing is enough", () => {
		const open = billing({ openZones: ["sin"] });
		expect(openPriceZones(open)).toEqual(["eu", "sin"]);
		expect(openLocationsFor(open)).toEqual(["hel1", "sin"]);
	});

	test("subscription billing needs the zone product of every sellable plan", () => {
		const missing = billing({
			mode: "subscription",
			openZones: ["us"],
			products: { "spark-us": "prod_1" },
		});
		expect(zoneClosedReason("us", missing)).toBe(
			"POLAR_PRODUCTS has no product for ember-us"
		);
		expect(openPriceZones(missing)).toEqual(["eu"]);

		const complete = billing({
			mode: "subscription",
			openZones: ["us"],
			products: { "ember-us": "prod_2", "spark-us": "prod_1" },
		});
		expect(openPriceZones(complete)).toEqual(["eu", "us"]);
		expect(openLocationsFor(complete)).toEqual(["hel1", "ash", "hil"]);
	});

	test("usage billing needs the zone's running meters", () => {
		const unmetered = billing({ mode: "usage", openZones: ["us", "sin"] });
		expect(zoneClosedReason("sin", unmetered)).toContain(
			'no running meters for price zone "sin"'
		);
		expect(openPriceZones(unmetered)).toEqual(["eu"]);
		expect(openPriceZones({ ...unmetered, meteredZones: ["sin"] })).toEqual([
			"eu",
			"sin",
		]);
	});
});

describe("installed open locations", () => {
	test("only Helsinki until something is installed", () => {
		expect(currentOpenLocations()).toEqual(LAUNCH_LOCATIONS);
		expect(isLocationOpen("hel1")).toBe(true);
		expect(isLocationOpen("ash")).toBe(false);
		expect(openLocationList().map((location) => location.id)).toEqual(["hel1"]);
		expect(isLocationOpen("nbg1")).toBe(false);
	});

	test("an installed list decides every check, without repeats", () => {
		installOpenLocations(["fsn1", "sin", "sin"]);
		expect(currentOpenLocations()).toEqual(["fsn1", "sin"]);
		expect(isLocationOpen("sin")).toBe(true);
		expect(isLocationOpen("nbg1")).toBe(false);
	});

	test("the catalog field needs at least one location", () => {
		expect(OpenLocationsSchema.safeParse([]).success).toBe(false);
		expect(OpenLocationsSchema.safeParse(["hel1"]).success).toBe(true);
		expect(OpenLocationsSchema.safeParse(["mars1"]).success).toBe(false);
	});
});

describe("defaultOpenLocation", () => {
	test("Helsinki while open, else the first open location", () => {
		expect(defaultOpenLocation()).toBe("hel1");
		installOpenLocations(["southeastasia", "eastasia"]);
		expect(defaultOpenLocation()).toBe("southeastasia");
	});
});
