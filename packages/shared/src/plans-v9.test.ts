import { describe, expect, test } from "bun:test";

import {
	CLIENT_CAPABILITIES,
	type ClientCapability,
	CURRENT_CLIENT_CAPABILITIES,
	clientCapabilitiesWith,
} from "./client-capabilities";
import { planIdForClient } from "./client-dto";
import { GAMES } from "./games";
import { planPricesIn } from "./location-prices";
import { extraMemoryMaxGb } from "./plan-addons";
import { validatePlanChange } from "./plan-change";
import { planIdSchemaFor } from "./plan-ids";
import {
	isRetiredPlan,
	PLANS,
	PRICE_ZONE_LIST,
	plansWith,
	planTakesAddons,
	planZoneSlug,
	SELLABLE_PLAN_LIST,
	V5_PLAN_IDS,
	V9_PLAN_IDS,
} from "./plans";
import {
	PLANS_V9_ON_SALE,
	recommendedPlanOnSale,
	withRecommendedPlans,
} from "./plans-v9-switch";

const ON = plansWith(true);

const sellableIds = (plans: ReturnType<typeof plansWith>) =>
	Object.values(plans)
		.filter((plan) => plan.sellable)
		.map((plan) => plan.id)
		.sort();

describe("plans v9 switched off (as released)", () => {
	test("the plans before are sold and the v9 ids are unknown", () => {
		expect(PLANS_V9_ON_SALE).toBe(false);
		expect(plansWith(false)).toBe(PLANS);
		expect(Object.keys(PLANS).sort()).toEqual([...V5_PLAN_IDS].sort());
		expect(SELLABLE_PLAN_LIST.map((plan) => plan.id)).toEqual([
			"spark",
			"ember",
			"blaze",
			"colossus",
		]);
		for (const id of V9_PLAN_IDS) {
			expect(planIdSchemaFor(false).safeParse(id).success).toBe(false);
		}
	});

	test("recommended plans and announced capabilities stay as they were", () => {
		expect(withRecommendedPlans(GAMES, false)).toBe(GAMES);
		expect(recommendedPlanOnSale("ember", false)).toBe("ember");
		expect(CURRENT_CLIENT_CAPABILITIES).not.toContain("plans-v9");
	});

	test("the plans retired in v5 are the only retired ones, without add-ons", () => {
		const retired = Object.values(PLANS).filter(isRetiredPlan);
		expect(retired.map((plan) => plan.id).sort()).toEqual(["inferno", "titan"]);
		expect(retired.some(planTakesAddons)).toBe(false);
	});
});

describe("plans v9 switched on", () => {
	test("sells only the v9 plans; the plans before keep id, price and slug", () => {
		expect(sellableIds(ON)).toEqual([...V9_PLAN_IDS].sort());
		for (const id of V5_PLAN_IDS) {
			expect(planIdSchemaFor(true).safeParse(id).success).toBe(true);
			expect(ON[id].priceMonthlyCents).toBe(PLANS[id].priceMonthlyCents);
			expect(ON[id].polarSlug).toBe(PLANS[id].polarSlug);
		}
		// The switch builds a new table and leaves the installed one alone.
		expect(PLANS.spark.sellable).toBe(true);
		expect(PLANS.titan.successorPlanId).toBe("colossus");
	});

	test("the lineup the decision lists", () => {
		expect(
			V9_PLAN_IDS.map((id) => [
				ON[id].name,
				ON[id].vcpu,
				ON[id].memoryMb / 1024,
				ON[id].priceMonthlyCents,
			])
		).toEqual([
			["Small", 2, 4, 999],
			["Medium", 4, 8, 1999],
			["Medium Plus", 6, 12, 2799],
			["Large", 8, 24, 4999],
			["Extra Large", 16, 32, 5999],
		]);
	});

	test("one price and one Polar product in every zone", () => {
		for (const id of V9_PLAN_IDS) {
			const plan = ON[id];
			for (const zone of PRICE_ZONE_LIST) {
				expect(planZoneSlug(plan, zone.id)).toBe(id);
				for (const location of zone.locations) {
					expect(planPricesIn(plan, location).priceMonthlyCents).toBe(
						plan.priceMonthlyCents
					);
				}
			}
		}
		expect(planZoneSlug(ON.spark, "us")).toBe("spark-us");
	});

	test("Extra Large is sold in Europe only, the others in every zone", () => {
		const zonesOf = (id: (typeof V9_PLAN_IDS)[number]) =>
			PRICE_ZONE_LIST.filter((zone) =>
				zone.locations.some((location) => ON[id].locations.includes(location))
			).map((zone) => zone.id);
		expect(zonesOf("extra-large")).toEqual(["eu"]);
		for (const id of ["small", "medium", "medium-plus", "large"] as const) {
			expect(zonesOf(id)).toEqual(["eu", "us", "sin"]);
		}
	});

	test("nobody on an older plan is told it is retired, and add-ons stay", () => {
		const plans = Object.values(ON);
		expect(plans.filter(isRetiredPlan)).toEqual([]);
		for (const id of ["spark", "ember", "blaze", "colossus"] as const) {
			expect(planTakesAddons(ON[id])).toBe(true);
			expect(extraMemoryMaxGb(ON[id], "hel1", plans)).toBe(
				extraMemoryMaxGb(PLANS[id], "hel1")
			);
		}
		expect(planTakesAddons(ON.inferno)).toBe(false);
		expect(planTakesAddons(ON.titan)).toBe(false);
	});

	test("a v9 plan runs on machines of a fixed size: no extra memory", () => {
		for (const id of V9_PLAN_IDS) {
			expect(extraMemoryMaxGb(ON[id], "hel1", Object.values(ON))).toBe(0);
		}
	});

	test("an existing server cannot move to a v9 plan", () => {
		const check = validatePlanChange({
			current: ON.spark,
			game: GAMES["minecraft-java"],
			location: "hel1",
			target: ON.large,
		});
		expect(check).toMatchObject({ code: "not_sellable", ok: false });
	});

	test("games recommend a v9 plan with at least the memory they had", () => {
		const games = withRecommendedPlans(GAMES, true);
		for (const [id, game] of Object.entries(games)) {
			const plan = ON[game.recommendedPlan];
			const before = PLANS[GAMES[id as keyof typeof GAMES].recommendedPlan];
			expect(plan.sellable).toBe(true);
			expect(plan.memoryMb).toBeGreaterThanOrEqual(before.memoryMb);
		}
	});

	test("clients get the newest plan id they can parse", () => {
		const ids = (...capabilities: ClientCapability[]) =>
			V9_PLAN_IDS.map((id) => planIdForClient(id, new Set(capabilities)));
		expect(ids("plans-v5", "plans-v9")).toEqual([...V9_PLAN_IDS]);
		expect(ids("plans-v5")).toEqual([
			"spark",
			"ember",
			"ember",
			"blaze",
			"colossus",
		]);
		expect(ids()).toEqual(["spark", "ember", "ember", "blaze", "titan"]);
		expect(clientCapabilitiesWith(true)).toEqual(CLIENT_CAPABILITIES);
	});
});
