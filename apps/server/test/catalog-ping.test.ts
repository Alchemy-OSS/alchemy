import { afterEach, describe, expect, it } from "bun:test";
import type { ClientCapability } from "@alchemy/shared/api";
import { LAUNCH_LOCATIONS } from "@alchemy/shared/locations";
import { installOpenLocations } from "@alchemy/shared/open-locations";

import { buildCatalog, locationsForClient } from "../src/routes/catalog";

afterEach(() => {
	installOpenLocations(LAUNCH_LOCATIONS);
});

describe("catalog ping addresses (#83)", () => {
	it("lists each open Azure region with its ping address", () => {
		installOpenLocations(["southeastasia", "eastasia", "westeurope"]);
		const catalog = buildCatalog("usage");
		const answer = locationsForClient(
			catalog,
			new Set<ClientCapability>(["regions-azure"])
		);
		expect(
			answer.locations.map(({ id, pingUrl }) => ({ id, pingUrl }))
		).toEqual([
			{
				id: "southeastasia",
				pingUrl: "https://southeastasia.api.cognitive.microsoft.com/",
			},
			{
				id: "eastasia",
				pingUrl: "https://eastasia.api.cognitive.microsoft.com/",
			},
			{
				id: "westeurope",
				pingUrl: "https://westeurope.api.cognitive.microsoft.com/",
			},
		]);
	});

	it("leaves the field out for a Hetzner location", () => {
		const catalog = buildCatalog("usage");
		expect(catalog.locations.map((location) => location.id)).toEqual(["hel1"]);
		expect("pingUrl" in (catalog.locations[0] ?? {})).toBe(false);
	});
});
