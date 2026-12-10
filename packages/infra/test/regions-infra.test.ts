import { describe, expect, test } from "bun:test";

import { planServerTypeIn } from "@alchemy/shared/hetzner-offers";
import { ALL_LOCATIONS, PLANS } from "@alchemy/shared/plans";

import { gameServerPlan, readGameServerInputs } from "../src/game-server";
import {
	capacityFallbackServerTypes,
	SERVER_TYPE_MEMORY_MB,
} from "../src/server-types";

/**
 * Server types per location: Hetzner sells a different generation per
 * region (the US runs the first CPX generation), so a game server and its
 * capacity fallbacks follow the location's own offer.
 */

const javaEnv = {
	GS_AGENT_TOKEN: "a".repeat(40),
	GS_CONTROL_PLANE_URL: "https://api.example.com",
	GS_GAME_ID: "minecraft-java",
	GS_LOCATION: "nbg1",
	GS_PLAN_ID: "spark",
	GS_RUNNING: "true",
	GS_SERVER_ID: "65f0c0ffee0123456789abcd",
	GS_SLUG: "mc-abc123",
} as const;

const serverTypeFor = (overrides: Record<string, string>) =>
	gameServerPlan(readGameServerInputs({ ...javaEnv, ...overrides })).vm
		?.serverType;

describe("server types per location", () => {
	test("each location creates the plan's own server type there (the US runs the first CPX generation)", () => {
		expect(serverTypeFor({ GS_LOCATION: "ash" })).toBe("cpx21");
		expect(serverTypeFor({ GS_LOCATION: "hil" })).toBe("cpx21");
		expect(serverTypeFor({ GS_LOCATION: "sin" })).toBe("cpx22");
		expect(serverTypeFor({ GS_LOCATION: "ash", GS_PLAN_ID: "colossus" })).toBe(
			"cpx51"
		);
		// A capacity fallback still wins in the US.
		expect(serverTypeFor({ GS_LOCATION: "ash", GS_SERVER_TYPE: "cpx22" })).toBe(
			"cpx22"
		);
	});

	test("capacity fallbacks are shared types with exactly the plan's memory, never the location's own type", () => {
		expect(capacityFallbackServerTypes(PLANS.spark, "nbg1")).toEqual([
			"cx23",
			"cpx21",
		]);
		expect(capacityFallbackServerTypes(PLANS.spark, "ash")).toEqual([
			"cpx22",
			"cx23",
		]);
		expect(capacityFallbackServerTypes(PLANS.colossus, "fsn1")).toEqual([
			"cx53",
			"cpx51",
		]);
		expect(capacityFallbackServerTypes(PLANS.colossus, "hil")).toEqual([
			"cpx62",
			"cx53",
		]);
		expect(capacityFallbackServerTypes(PLANS.inferno, "nbg1")).toEqual([
			"cpx42",
			"cx43",
			"cpx41",
		]);
		for (const plan of Object.values(PLANS)) {
			for (const location of ALL_LOCATIONS) {
				expect(SERVER_TYPE_MEMORY_MB[planServerTypeIn(plan, location)]).toBe(
					plan.memoryMb
				);
			}
		}
	});
});
