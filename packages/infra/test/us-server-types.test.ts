import { describe, expect, test } from "bun:test";

import { SELLABLE_PLAN_LIST, serverTypeIn } from "@alchemy/shared/plans";

import { gameServerPlan, readGameServerInputs } from "../src/game-server";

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

const vmTypeFor = (overrides: Record<string, string>) =>
	gameServerPlan(readGameServerInputs({ ...javaEnv, ...overrides })).vm
		?.serverType;

describe("go-live: US servers run the first CPX generation", () => {
	test("each plan in Ashburn and Hillsboro provisions its mapped type", () => {
		const expected = {
			blaze: "cpx41",
			colossus: "cpx51",
			ember: "cpx31",
			spark: "cpx21",
		};
		for (const location of ["ash", "hil"]) {
			for (const [planId, type] of Object.entries(expected)) {
				expect(vmTypeFor({ GS_LOCATION: location, GS_PLAN_ID: planId })).toBe(
					type
				);
			}
		}
	});

	test("Europe and Singapore keep the plan's own type", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const location of ["nbg1", "fsn1", "hel1", "sin"] as const) {
				expect(vmTypeFor({ GS_LOCATION: location, GS_PLAN_ID: plan.id })).toBe(
					plan.hetznerServerType
				);
				expect(serverTypeIn(plan, location)).toBe(plan.hetznerServerType);
			}
		}
	});

	test("a capacity fallback in the US is checked against the plan's memory", () => {
		// cpx41 has at least the 8 GB Ember needs; cpx21 (4 GB) does not.
		expect(
			vmTypeFor({
				GS_LOCATION: "ash",
				GS_PLAN_ID: "ember",
				GS_SERVER_TYPE: "cpx41",
			})
		).toBe("cpx41");
		expect(() =>
			vmTypeFor({
				GS_LOCATION: "hil",
				GS_PLAN_ID: "ember",
				GS_SERVER_TYPE: "cpx21",
			})
		).toThrow("less than plan");
	});
});
