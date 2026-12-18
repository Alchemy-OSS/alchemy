import { afterEach, describe, expect, test } from "bun:test";

import {
	AZURE_LOCATION_IDS,
	azurePingUrl,
	HETZNER_LOCATION_IDS,
	LAUNCH_LOCATIONS,
	LOCATIONS,
} from "./locations";
import { installOpenLocations, openLocationList } from "./open-locations";

afterEach(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

describe("location ping addresses (#83)", () => {
	test("every Azure region pings its own regional HTTPS host", () => {
		for (const id of AZURE_LOCATION_IDS) {
			const url = new URL(LOCATIONS[id].pingUrl ?? "");
			expect(url.protocol).toBe("https:");
			expect(url.hostname).toBe(`${id}.api.cognitive.microsoft.com`);
			expect(LOCATIONS[id].pingUrl).toBe(azurePingUrl(id));
		}
	});

	test("Hetzner locations have no ping address", () => {
		for (const id of HETZNER_LOCATION_IDS) {
			expect(LOCATIONS[id].pingUrl).toBeUndefined();
		}
	});

	test("the open location list carries the ping addresses", () => {
		installOpenLocations(["southeastasia", "swedencentral"]);
		expect(
			openLocationList().map((location) => [location.id, location.pingUrl])
		).toEqual([
			["southeastasia", "https://southeastasia.api.cognitive.microsoft.com/"],
			["swedencentral", "https://swedencentral.api.cognitive.microsoft.com/"],
		]);
	});
});
