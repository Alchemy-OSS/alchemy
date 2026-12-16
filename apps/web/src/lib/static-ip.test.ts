/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import { COMPARE_FEATURES } from "./host-compare";
import { keepsAddress } from "./static-ip";

describe("keepsAddress", () => {
	test("Azure servers keep their address without the add-on", () => {
		expect(keepsAddress({ location: "westeurope", staticIp: false })).toBe(
			true
		);
	});

	test("Hetzner servers need the add-on", () => {
		expect(keepsAddress({ location: "fsn1", staticIp: false })).toBe(false);
		expect(keepsAddress({ location: "fsn1", staticIp: true })).toBe(true);
	});
});

test("the host comparison does not claim wake on join", () => {
	const row = COMPARE_FEATURES.find(
		(feature) => feature.label === "Wakes when a player joins"
	);
	expect(row?.alchemy).toBe("no");
});
