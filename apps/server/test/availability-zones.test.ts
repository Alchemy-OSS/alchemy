import { describe, expect, test } from "bun:test";
import { HetznerServerTypesResponseSchema } from "@alchemy/shared/availability";
import { isHetznerLocation, PLANS } from "@alchemy/shared/plans";

import type { HetznerReader } from "../src/lib/hetzner-api";
import { HetznerAvailability } from "../src/lib/hetzner-availability";

/**
 * Hetzner sells other server types in the US (cpx21 ... cpx51), so stock
 * and capacity fallbacks are checked against the location's own type.
 */
describe("availability per location (planServerTypeIn)", () => {
	const types = HetznerServerTypesResponseSchema.parse({
		server_types: [
			{
				// Ember's European type, also listed in Hillsboro.
				locations: [
					{ available: true, name: "nbg1" },
					{ available: true, name: "hil" },
				],
				memory: PLANS.ember.memoryMb / 1024,
				name: PLANS.ember.hetznerServerType,
			},
			{
				// The US runs ember on cpx31: in stock in Ashburn, sold out in Hillsboro.
				locations: [
					{ available: true, name: "ash" },
					{ available: false, name: "hil" },
				],
				memory: PLANS.ember.memoryMb / 1024,
				name: "cpx31",
			},
		],
	}).server_types;
	const reader = (): HetznerReader => ({
		count: () => Promise.resolve(0),
		get: () => Promise.resolve({}),
		list: () => Promise.resolve(types as unknown[]),
	});

	test("stock is read for the location's own server type", async () => {
		const availability = new HetznerAvailability({ reader: reader() });
		expect(await availability.inStock("ember", "ash")).toBe(true);
		expect(await availability.inStock("ember", "hil")).toBe(false);
		expect(await availability.inStock("ember", "nbg1")).toBe(true);
		expect(
			(await availability.availability()).plans.ember?.filter(isHetznerLocation)
		).toEqual(["nbg1", "ash"]);
	});

	test("a fallback is another type in stock there, never the location's own", async () => {
		const availability = new HetznerAvailability({ reader: reader() });
		// cpx32 is in stock in Hillsboro: a fallback there for the sold-out cpx31.
		expect(await availability.fallbackServerType(PLANS.ember, "hil")).toBe(
			"cpx32"
		);
		// Nothing else with 8 GB is in stock in Ashburn.
		expect(
			await availability.fallbackServerType(PLANS.ember, "ash")
		).toBeNull();
	});
});
