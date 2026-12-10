import { describe, expect, it } from "bun:test";

import { EXTRA_MEMORY_PRICE } from "./addon-prices";
import { HOURS_PER_MONTH } from "./economics";
import { planInLocation } from "./location-prices";
import {
	EXTRA_MEMORY_STEP_GB,
	extraMemoryHourlyCentsPerGb,
	extraMemoryMaxGb,
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	MAX_EXTRA_SERVERS,
	monthlyPeriodStart,
	NO_PLAN_ADDONS,
	nextLargerPlan,
	PlanAddonsApplyInputSchema,
	type PlanAddonsCheck,
	PlanAddonsInputSchema,
	planAddonsMonthlyCents,
	planAddonsRefusal,
	proratedCents,
	remainingShare,
} from "./plan-addons";
import { ALL_LOCATIONS, PLANS, SELLABLE_PLAN_LIST } from "./plans";

const HEL = "hel1";

function check(overrides: Partial<PlanAddonsCheck> = {}): PlanAddonsCheck {
	return {
		current: NO_PLAN_ADDONS,
		isExtraServer: false,
		location: HEL,
		plan: PLANS.spark,
		platformMode: "subscription",
		serverMode: "subscription",
		target: { extraMemoryGb: 1, extraServers: 0 },
		trial: false,
		...overrides,
	};
}

describe("plan add-on prices", () => {
	it("sells extra memory at US$5.49 per GB a month", () => {
		expect(EXTRA_MEMORY_PRICE.monthlyCents).toBe(549);
		expect(extraMemoryMonthlyCentsPerGb()).toBe(549);
	});

	it("charges the monthly price / 730 per GB and running hour", () => {
		expect(extraMemoryHourlyCentsPerGb()).toBe(549 / HOURS_PER_MONTH);
	});

	it("keeps extra memory dearer per GB than the 16 GB and 32 GB plans", () => {
		for (const plan of [PLANS.blaze, PLANS.colossus]) {
			const perGb = plan.priceMonthlyCents / (plan.memoryMb / 1024);
			expect(extraMemoryMonthlyCentsPerGb()).toBeGreaterThan(perGb);
		}
	});

	it("prices an extra server at the plan's own monthly price in its zone", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			for (const location of ALL_LOCATIONS) {
				expect(extraServerMonthlyCents(plan, location)).toBe(
					planInLocation(plan, location).priceMonthlyCents
				);
			}
		}
		expect(extraServerMonthlyCents(PLANS.spark, HEL)).toBe(2399);
	});

	it("adds both add-ons into one monthly price", () => {
		expect(
			planAddonsMonthlyCents(PLANS.ember, HEL, {
				extraMemoryGb: 2,
				extraServers: 1,
			})
		).toBe(2 * 549 + 4299);
		expect(planAddonsMonthlyCents(PLANS.ember, HEL, NO_PLAN_ADDONS)).toBe(0);
	});
});

describe("extra memory limits", () => {
	it("sells memory in whole GB", () => {
		expect(EXTRA_MEMORY_STEP_GB).toBe(1);
	});

	it("stops below the next larger plan in Europe", () => {
		expect(extraMemoryMaxGb(PLANS.spark, HEL)).toBe(3);
		expect(extraMemoryMaxGb(PLANS.ember, HEL)).toBe(7);
		expect(extraMemoryMaxGb(PLANS.blaze, HEL)).toBe(13);
	});

	it("sells none on the largest plan or a retired plan", () => {
		expect(nextLargerPlan(PLANS.colossus)).toBeNull();
		expect(extraMemoryMaxGb(PLANS.colossus, HEL)).toBe(0);
		expect(extraMemoryMaxGb(PLANS.inferno, HEL)).toBe(0);
		expect(extraMemoryMaxGb(PLANS.titan, HEL)).toBe(0);
	});

	it("keeps a plan plus its most extra memory cheaper and smaller than the next plan everywhere", () => {
		for (const plan of SELLABLE_PLAN_LIST) {
			const next = nextLargerPlan(plan);
			if (!next) {
				continue;
			}
			for (const location of ALL_LOCATIONS) {
				const max = extraMemoryMaxGb(plan, location);
				const withMax =
					planInLocation(plan, location).priceMonthlyCents + max * 549;
				expect(withMax).toBeLessThan(
					planInLocation(next, location).priceMonthlyCents
				);
				expect(plan.memoryMb + max * 1024).toBeLessThan(next.memoryMb);
			}
		}
	});
});

describe("proration", () => {
	const periodEnd = new Date("2026-12-31T00:00:00Z");

	it("starts a monthly period one calendar month before its end", () => {
		expect(monthlyPeriodStart(periodEnd).toISOString()).toBe(
			"2026-11-30T00:00:00.000Z"
		);
	});

	it("charges the whole difference at the start of a period", () => {
		const now = monthlyPeriodStart(periodEnd);
		expect(
			proratedCents({
				afterMonthlyCents: 549,
				beforeMonthlyCents: 0,
				now,
				periodEnd,
			})
		).toBe(549);
	});

	it("charges half halfway through", () => {
		const start = monthlyPeriodStart(periodEnd).getTime();
		const now = new Date((start + periodEnd.getTime()) / 2);
		expect(remainingShare(periodEnd, now)).toBeCloseTo(0.5, 10);
		expect(
			proratedCents({
				afterMonthlyCents: 1098,
				beforeMonthlyCents: 0,
				now,
				periodEnd,
			})
		).toBe(549);
	});

	it("credits a removal as a negative amount", () => {
		const start = monthlyPeriodStart(periodEnd).getTime();
		const now = new Date(start + (periodEnd.getTime() - start) * 0.75);
		expect(
			proratedCents({
				afterMonthlyCents: 0,
				beforeMonthlyCents: 2399,
				now,
				periodEnd,
			})
		).toBe(-600);
	});

	it("charges nothing after the period ended or when nothing changes", () => {
		expect(
			proratedCents({
				afterMonthlyCents: 549,
				beforeMonthlyCents: 0,
				now: new Date("2027-01-02T00:00:00Z"),
				periodEnd,
			})
		).toBe(0);
		expect(
			proratedCents({
				afterMonthlyCents: 549,
				beforeMonthlyCents: 549,
				now: new Date("2026-12-15T00:00:00Z"),
				periodEnd,
			})
		).toBe(0);
	});

	it("never charges more than a full month for a date before the period", () => {
		expect(remainingShare(periodEnd, new Date("2026-01-01T00:00:00Z"))).toBe(1);
	});
});

describe("refusals", () => {
	it("allows extra memory within the limit on a monthly plan", () => {
		expect(planAddonsRefusal(check())).toBeNull();
		expect(
			planAddonsRefusal(
				check({ target: { extraMemoryGb: 3, extraServers: 0 } })
			)
		).toBeNull();
	});

	it("refuses memory over the plan's limit", () => {
		expect(
			planAddonsRefusal(
				check({ target: { extraMemoryGb: 4, extraServers: 0 } })
			)?.code
		).toBe("plan_addon_limit");
		expect(
			planAddonsRefusal(
				check({
					plan: PLANS.colossus,
					target: { extraMemoryGb: 1, extraServers: 0 },
				})
			)?.message
		).toContain("cannot take extra memory");
	});

	it("refuses more extra servers than the maximum", () => {
		expect(
			planAddonsRefusal(
				check({
					target: { extraMemoryGb: 0, extraServers: MAX_EXTRA_SERVERS + 1 },
				})
			)?.code
		).toBe("plan_addon_limit");
		expect(
			planAddonsRefusal(
				check({ target: { extraMemoryGb: 0, extraServers: MAX_EXTRA_SERVERS } })
			)
		).toBeNull();
	});

	it("refuses part GB and negative counts", () => {
		expect(
			planAddonsRefusal(
				check({ target: { extraMemoryGb: 1.5, extraServers: 0 } })
			)?.code
		).toBe("plan_addon_step");
		expect(
			planAddonsRefusal(
				check({ target: { extraMemoryGb: 0, extraServers: -1 } })
			)?.code
		).toBe("plan_addon_step");
	});

	it("refuses a trial and an extra server", () => {
		expect(planAddonsRefusal(check({ trial: true }))?.code).toBe(
			"plan_addon_trial"
		);
		expect(planAddonsRefusal(check({ isExtraServer: true }))?.code).toBe(
			"plan_addon_extra_server"
		);
	});

	it("refuses adding to a retired plan but lets the owner remove", () => {
		expect(planAddonsRefusal(check({ plan: PLANS.inferno }))?.code).toBe(
			"plan_addon_retired_plan"
		);
		expect(
			planAddonsRefusal(
				check({
					current: { extraMemoryGb: 2, extraServers: 1 },
					plan: PLANS.inferno,
					target: { extraMemoryGb: 0, extraServers: 0 },
				})
			)
		).toBeNull();
	});

	it("lets the owner keep memory above a lowered limit but not add more", () => {
		const current = { extraMemoryGb: 5, extraServers: 0 };
		expect(
			planAddonsRefusal(
				check({ current, target: { extraMemoryGb: 4, extraServers: 0 } })
			)
		).toBeNull();
		expect(
			planAddonsRefusal(
				check({ current, target: { extraMemoryGb: 6, extraServers: 0 } })
			)?.code
		).toBe("plan_addon_limit");
	});

	it("sells extra servers only with monthly plans", () => {
		const refusal = planAddonsRefusal(
			check({
				platformMode: "usage",
				serverMode: "usage",
				target: { extraMemoryGb: 0, extraServers: 1 },
			})
		);
		expect(refusal?.code).toBe("plan_addon_needs_monthly_plan");
		expect(refusal?.message).toContain("create another server");
		expect(
			planAddonsRefusal(check({ platformMode: "usage", serverMode: "usage" }))
		).toBeNull();
	});

	it("offers nothing to a free server while billing is on, everything while it is off", () => {
		expect(planAddonsRefusal(check({ serverMode: "free" }))?.code).toBe(
			"plan_addon_not_offered"
		);
		// An older hourly server while the platform sells monthly plans.
		expect(planAddonsRefusal(check({ serverMode: "usage" }))?.code).toBe(
			"plan_addon_not_offered"
		);
		expect(
			planAddonsRefusal(
				check({ platformMode: "disabled", serverMode: "subscription" })
			)
		).toBeNull();
		expect(
			planAddonsRefusal(
				check({
					platformMode: "disabled",
					serverMode: "free",
					target: { extraMemoryGb: 1, extraServers: 1 },
				})
			)
		).toBeNull();
	});
});

describe("input schemas", () => {
	it("accepts whole numbers and defaults the removed servers", () => {
		expect(
			PlanAddonsInputSchema.parse({ extraMemoryGb: 2, extraServers: 1 })
		).toEqual({ extraMemoryGb: 2, extraServers: 1, removeServerIds: [] });
	});

	it("rejects part GB, negative and too many servers", () => {
		expect(
			PlanAddonsInputSchema.safeParse({ extraMemoryGb: 0.5, extraServers: 0 })
				.success
		).toBe(false);
		expect(
			PlanAddonsInputSchema.safeParse({ extraMemoryGb: -1, extraServers: 0 })
				.success
		).toBe(false);
		expect(
			PlanAddonsInputSchema.safeParse({
				extraMemoryGb: 0,
				extraServers: MAX_EXTRA_SERVERS + 1,
			}).success
		).toBe(false);
	});

	it("needs the confirmed amount to apply", () => {
		expect(
			PlanAddonsApplyInputSchema.safeParse({
				extraMemoryGb: 1,
				extraServers: 0,
			}).success
		).toBe(false);
		expect(
			PlanAddonsApplyInputSchema.safeParse({
				acceptedDueNowCents: 549,
				extraMemoryGb: 1,
				extraServers: 0,
			}).success
		).toBe(true);
	});
});
