import { describe, expect, test } from "bun:test";

import {
	HetznerServerTypesResponseSchema,
	isPlanInStock,
	PlanAvailabilityResponseSchema,
	planAvailabilityFromServerTypes,
} from "./availability";
import { AZURE_LOCATION_IDS, isAzureLocation, type LocationId } from "./plans";

// Moved from v5-contract.test.ts (B3) when the Azure regions came in.
describe("v5 availability: stock (B3)", () => {
	const now = new Date("2026-10-24T12:00:00Z");

	test("stock is read from server_types locations[].available", () => {
		const response = HetznerServerTypesResponseSchema.parse({
			server_types: [
				{
					locations: [
						{ available: true, name: "fsn1" },
						{ available: true, name: "nbg1" },
						{ available: false, name: "hel1" },
					],
					name: "cpx22",
				},
				{
					locations: [
						{
							available: true,
							deprecation: { unavailable_after: "2026-10-01T00:00:00Z" },
							name: "fsn1",
						},
						{ name: "nbg1" },
					],
					name: "cpx32",
				},
				{
					deprecation: { unavailable_after: "2026-09-01T00:00:00Z" },
					locations: [{ available: true, name: "fsn1" }],
					name: "cpx42",
				},
			],
		});
		const map = planAvailabilityFromServerTypes(response, now);
		const hetzner = (ids: readonly LocationId[] | undefined) =>
			(ids ?? []).filter((id) => !isAzureLocation(id));
		expect(hetzner(map.spark)).toEqual(["fsn1", "nbg1"]);
		expect(hetzner(map.ember)).toEqual(["nbg1"]);
		expect(hetzner(map.blaze)).toEqual([]);
		expect(map.colossus).toEqual([]);
		// Azure regions have no Hetzner stock: every plan with an Azure size lists them all.
		expect(map.spark?.filter(isAzureLocation)).toEqual([...AZURE_LOCATION_IDS]);
		expect(map.blaze?.filter(isAzureLocation)).toEqual([...AZURE_LOCATION_IDS]);
		const dto = PlanAvailabilityResponseSchema.parse({
			checkedAt: now.toISOString(),
			plans: { ...map, future: ["fsn1"] },
			source: "live",
		});
		expect(isPlanInStock(dto, "spark", "nbg1")).toBe(true);
		expect(isPlanInStock(dto, "spark", "hel1")).toBe(false);
		expect(isPlanInStock(dto, "unknown", "fsn1")).toBe(false);
	});
});
