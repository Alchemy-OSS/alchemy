import { describe, expect, test } from "bun:test";

import { CreateServerInputSchema } from "./api";
import { DEFAULT_LOCATION } from "./default-location";
import { isLocationOpen, PLAN_LIST } from "./plans";

describe("default location of a new server (money review #3)", () => {
	test("a create without a location is a Helsinki server", () => {
		const input = CreateServerInputSchema.parse({
			gameId: "minecraft-java",
			name: "Castle",
			planId: "ember",
		});
		expect(input.location).toBe(DEFAULT_LOCATION);
	});

	test("a location the caller picked is kept", () => {
		const input = CreateServerInputSchema.parse({
			gameId: "minecraft-java",
			location: "nbg1",
			name: "Castle",
			planId: "ember",
		});
		expect(input.location).toBe("nbg1");
	});

	test("the default is open and sells every plan on sale", () => {
		expect(isLocationOpen(DEFAULT_LOCATION)).toBe(true);
		for (const plan of PLAN_LIST.filter((p) => p.sellable)) {
			expect(plan.locations).toContain(DEFAULT_LOCATION);
		}
	});
});
