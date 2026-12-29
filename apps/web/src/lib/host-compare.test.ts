import { describe, expect, test } from "bun:test";
import { V9_PLANS } from "@alchemy/shared/plans-v9";
import {
	alchemyMaths,
	alchemyMonthly,
	COMPARE_FEATURES,
	compareFeatures,
	compareRows,
	compareVerdict,
	multipleLabel,
	RIVAL_HOSTS,
	rivalMonthlyCents,
	USD_PER_EUR,
} from "./host-compare";

const ANY_HOUR = /hour/i;

const PLAN = { asleepHourlyCents: 0.3, hourlyCents: 1.9, monthlyCents: 999 };
const HOURS = 730;
const MINIMUM = 300;

function rival(id: string) {
	const host = RIVAL_HOSTS.find((entry) => entry.id === id);
	if (!host) {
		throw new Error(`No host ${id}`);
	}
	return host;
}

describe("other hosts' month", () => {
	test("a flat price does not move with play time", () => {
		const { 4096: price } = rival("apex").prices;
		expect(rivalMonthlyCents(price, 0)).toBe(1499);
		expect(rivalMonthlyCents(price, HOURS)).toBe(1499);
	});

	test("an hourly price without a limit keeps climbing", () => {
		const { 4096: price } = rival("exaroton").prices;
		// 100 hours at EUR 0.04, in US cents.
		expect(rivalMonthlyCents(price, 100)).toBe(
			Math.round(4 * USD_PER_EUR * 100)
		);
		expect(rivalMonthlyCents(price, HOURS)).toBe(
			Math.round(0.04 * HOURS * USD_PER_EUR * 100)
		);
	});

	test("a storage fee is the least a month costs", () => {
		const { 4096: price } = rival("exaroton").prices;
		expect(rivalMonthlyCents(price, 0)).toBe(
			Math.round(0.1 * USD_PER_EUR * 100)
		);
	});

	test("every host has a price for every size, and bigger costs more", () => {
		for (const host of RIVAL_HOSTS) {
			const small = rivalMonthlyCents(host.prices[4096], HOURS);
			const large = rivalMonthlyCents(host.prices[8192], HOURS);
			expect(large).toBeGreaterThan(small);
		}
	});

	test("a monthly limit stops the climb", () => {
		const { 4096: price } = rival("voxelrun").prices;
		expect(rivalMonthlyCents(price, HOURS)).toBe(
			Math.round(10 * USD_PER_EUR * 100)
		);
	});
});

describe("Alchemy's month", () => {
	test("takes whichever way of paying is cheaper", () => {
		expect(alchemyMonthly(PLAN, 3, HOURS, MINIMUM).mode).toBe("usage");
		expect(alchemyMonthly(PLAN, 24, HOURS, MINIMUM)).toMatchObject({
			cents: 999,
			mode: "monthly",
		});
	});

	test("never drops below the usage minimum", () => {
		expect(alchemyMonthly(PLAN, 0, HOURS, MINIMUM).cents).toBe(300);
	});

	test("shows its sum on hourly billing", () => {
		const month = alchemyMonthly(PLAN, 3, HOURS, MINIMUM);
		expect(alchemyMaths(PLAN, month, MINIMUM)).toBe(
			"91 hours online × $0.019 + 639 hours asleep × $0.003 = $3.65."
		);
	});

	test("says when the minimum or the flat price wins", () => {
		const idle = alchemyMonthly(PLAN, 0, HOURS, MINIMUM);
		expect(alchemyMaths(PLAN, idle, MINIMUM)).toBe(
			"730 hours asleep × $0.003 = $2.19, raised to the $3.00 monthly minimum."
		);
		const always = alchemyMonthly(PLAN, 24, HOURS, MINIMUM);
		expect(alchemyMaths(PLAN, always, MINIMUM)).toBe(
			"Paying by the hour would come to $13.87, so the flat $9.99 a month is the better buy."
		);
	});
});

describe("monthly plans only (the hosted service)", () => {
	test("Alchemy's month is always the flat price, with no hourly sum", () => {
		for (const hours of [0, 3, 24]) {
			const month = alchemyMonthly(PLAN, hours, HOURS, MINIMUM, false);
			expect(month).toMatchObject({ cents: 999, mode: "monthly" });
			const maths = alchemyMaths(PLAN, month, MINIMUM, false);
			expect(maths).toBe("a flat $9.99 a month, however much you play.");
			expect(maths).not.toMatch(ANY_HOUR);
		}
		const alchemy = compareRows(
			alchemyMonthly(PLAN, 3, HOURS, MINIMUM, false),
			4096,
			3,
			HOURS
		).find((row) => row.isAlchemy);
		expect(alchemy?.billing).toBe("Flat monthly price");
	});

	test("Alchemy gets no tick for paying by the hour; usage billing keeps it", () => {
		const hourlyRow = (hourly: boolean) =>
			compareFeatures(hourly).find((row) => row.label === "Pay by the hour");
		expect(hourlyRow(false)?.alchemy).toBe("no");
		expect(hourlyRow(false)?.rivals).toEqual(hourlyRow(true)?.rivals ?? {});
		expect(hourlyRow(true)?.alchemy).toBe("yes");
		expect(compareFeatures(true)).toBe(COMPARE_FEATURES);
	});
});

describe("the ranking", () => {
	test("is cheapest first and says so when Alchemy is not", () => {
		const alchemy = alchemyMonthly(PLAN, 3, HOURS, MINIMUM);
		const rows = compareRows(alchemy, 4096, 3, HOURS);
		const prices = rows.map((row) => row.cents);
		expect(prices).toEqual(prices.toSorted((a, b) => a - b));
		expect(rows).toHaveLength(RIVAL_HOSTS.length + 1);
		// VoxelRun's EUR 0.02 an hour undercuts 1.9 cents plus the asleep rate.
		expect(rows[0]?.id).toBe("voxelrun");
		expect(compareVerdict(rows)).toBe(
			"VoxelRun costs less than Alchemy at this much play."
		);
	});

	test("names Alchemy the cheapest only when it is", () => {
		const rows = compareRows({ cents: 1, mode: "usage" }, 4096, 3, HOURS);
		expect(rows[0]?.isAlchemy).toBe(true);
		expect(compareVerdict(rows)).toBe(
			"Alchemy costs the least of the 6 at this much play."
		);
		const last = compareRows(
			{ cents: 99_999, mode: "monthly" },
			4096,
			3,
			HOURS
		);
		expect(compareVerdict(last)).toBe(
			"Every host here costs less than Alchemy at this much play."
		);
	});

	test("multiples read short", () => {
		expect(multipleLabel(2.44)).toBe("2.4x");
		expect(multipleLabel(12.4)).toBe("12x");
		expect(multipleLabel(0.55)).toBe("0.6x");
	});
});

describe("the feature table", () => {
	test("only names hosts that are compared", () => {
		const ids = new Set(RIVAL_HOSTS.map((host) => host.id));
		for (const feature of COMPARE_FEATURES) {
			for (const id of Object.keys(feature.rivals)) {
				expect(ids.has(id)).toBe(true);
			}
		}
	});

	test("every source is the host's own https page", () => {
		for (const host of RIVAL_HOSTS) {
			expect(host.source.startsWith("https://")).toBe(true);
		}
	});
});

/**
 * Pricing v2 (Spark 4 GB and Ember 8 GB on the new machines), against the
 * other hosts' prices read on COMPARED_ON. Update together with the figures.
 */
describe("at pricing v2", () => {
	const SPARK = {
		asleepHourlyCents: 0.2,
		hourlyCents: 5.5,
		monthlyCents: 2999,
	};
	const EMBER = {
		asleepHourlyCents: 0.4,
		hourlyCents: 9.9,
		monthlyCents: 5799,
	};
	const place = (plan: typeof SPARK, size: 4096 | 8192, hours: number) => {
		const month = alchemyMonthly(plan, hours, HOURS, MINIMUM);
		const rows = compareRows(month, size, hours, HOURS);
		return {
			cents: month.cents,
			place: rows.findIndex((row) => row.isAlchemy) + 1,
			rows,
		};
	};

	test("Spark, 3 hours a day: by the hour, third of six", () => {
		const { cents, place: at, rows } = place(SPARK, 4096, 3);
		expect(cents).toBe(630);
		expect(at).toBe(3);
		expect(compareVerdict(rows)).toBe(
			"VoxelRun and exaroton cost less than Alchemy at this much play."
		);
	});

	test("Spark, always on: the $29.99 monthly cap, fifth of six", () => {
		const { cents, place: at } = place(SPARK, 4096, 24);
		expect(cents).toBe(2999);
		expect(at).toBe(5);
	});

	test("Ember, 1 hour a day: by the hour, third of six", () => {
		const { cents, place: at } = place(EMBER, 8192, 1);
		expect(cents).toBe(581);
		expect(at).toBe(3);
	});
});

/** The table takes the plan on sale with each size, so v9 needs no edit here. */
describe("with plans v9 on sale", () => {
	test("Small and Medium, always on, cost the least", () => {
		const sizes = [
			[V9_PLANS.small, 4096],
			[V9_PLANS.medium, 8192],
		] as const;
		for (const [plan, size] of sizes) {
			expect(plan.memoryMb).toBe(size);
			const month = alchemyMonthly(
				{
					asleepHourlyCents: plan.priceHibernatedHourlyCents,
					hourlyCents: plan.priceHourlyCents,
					monthlyCents: plan.priceMonthlyCents,
				},
				24,
				HOURS,
				MINIMUM,
				false
			);
			const rows = compareRows(month, size, 24, HOURS);
			expect(rows[0]?.isAlchemy).toBe(true);
			expect(rows[0]?.cents).toBe(plan.priceMonthlyCents);
		}
	});
});
