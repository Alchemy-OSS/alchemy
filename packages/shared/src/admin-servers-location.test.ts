import { describe, expect, test } from "bun:test";

import { complimentaryLocation, serverLocation } from "./admin-servers";

/** #36: an East Asia machine showed as Virginia. */

describe("where a complimentary server runs", () => {
	test("an Azure region keeps its own place or the nearest one", () => {
		const area = (region: string) => complimentaryLocation("azure", region);
		expect(area("southeastasia")).toBe("southeastasia");
		for (const region of ["eastasia", "japaneast", "koreacentral"]) {
			expect(["ash", "hil"]).not.toContain(area(region));
		}
		expect(area("canadacentral")).toBe("ash");
		expect(area("brazilsouth")).toBe("ash");
		expect(area("swedencentral")).toBe("swedencentral");
		expect(area("norwayeast")).toBe("hel1");
		expect(area("southafricanorth")).toBe("sin");
	});

	test("its region decides over the location an older record stored", () => {
		const server = {
			complimentary: { provider: "azure", region: "eastasia" },
			location: "ash",
		} as const;
		expect(serverLocation(server)).toBe(
			complimentaryLocation("azure", "eastasia")
		);
		expect(serverLocation(server)).not.toBe("ash");
		expect(serverLocation({ complimentary: null, location: "ash" })).toBe(
			"ash"
		);
	});
});
