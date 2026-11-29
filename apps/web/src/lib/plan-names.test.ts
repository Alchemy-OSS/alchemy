import { describe, expect, test } from "bun:test";
import { GAME_LIST } from "@alchemy/shared/games";
import { SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";
import { gamePlanName, planNameFor } from "./plan-names";

describe("game plan names", () => {
	test("every game names every plan on sale, with no repeats", () => {
		for (const game of GAME_LIST) {
			const names = SELLABLE_PLAN_LIST.map((plan) =>
				gamePlanName(plan, game.id)
			);
			expect(names.every(Boolean)).toBe(true);
			expect(new Set(names).size).toBe(names.length);
		}
	});

	test("TF2 runs from Scout to Heavy and up", () => {
		const names = SELLABLE_PLAN_LIST.toSorted(
			(a, b) => a.memoryMb - b.memoryMb
		).map((plan) => planNameFor(plan, "tf2"));
		expect(names.slice(0, 3)).toEqual(["Scout", "Soldier", "Heavy"]);
	});

	test("falls back to the plan's own name without a game", () => {
		const [plan] = SELLABLE_PLAN_LIST;
		if (!plan) {
			throw new Error("No plans configured");
		}
		expect(planNameFor(plan, undefined)).toBe(plan.name);
		expect(planNameFor(plan, "not-a-game")).toBe(plan.name);
	});
});
