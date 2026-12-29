import { describe, expect, test } from "bun:test";

import {
	flatPlanFloors,
	flatPlanViolations,
	MIN_FLAT_PLAN_MARGIN,
} from "./plan-floors";

describe("sale floors of the v9 plans (issue #4)", () => {
	test("price, dearest machine, cost and margin of every plan", () => {
		expect(
			flatPlanFloors().map((floor) => [
				floor.planId,
				floor.priceCents,
				floor.serverType,
				Math.round(floor.costCents),
				Math.round(floor.margin * 1000) / 1000,
			])
		).toEqual([
			["small", 999, "vps-2027-model1", 636, 0.193],
			["medium", 1999, "vps-2027-model2", 1101, 0.305],
			["medium-plus", 2799, "vps-2027-model3", 1546, 0.311],
			["large", 4999, "vps-2027-model4", 2884, 0.294],
			["extra-large", 5999, "cx53", 3599, 0.272],
		]);
	});

	test("every price clears the sale floor", () => {
		expect(flatPlanViolations()).toEqual([]);
		for (const floor of flatPlanFloors()) {
			expect(floor.priceCents).toBeGreaterThanOrEqual(floor.minimumPriceCents);
		}
	});

	test("a price under the floor is reported", () => {
		expect(MIN_FLAT_PLAN_MARGIN).toBe(0.15);
		expect(flatPlanViolations(0.2).map((floor) => floor.planId)).toEqual([
			"small",
		]);
	});
});
