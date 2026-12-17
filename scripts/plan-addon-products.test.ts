import { describe, expect, test } from "bun:test";

import {
	extraMemoryMonthlyCentsPerGb,
	extraServerMonthlyCents,
	extraServerProductSlug,
} from "../packages/shared/src/plan-addons";
import {
	PLANS,
	PRICE_ZONE_LIST,
	SELLABLE_PLAN_LIST,
} from "../packages/shared/src/plans";
import {
	type AddonProductSpec,
	type AddonProductsApi,
	type ExistingProduct,
	type FetchLike,
	formatLines,
	parseArgs,
	planAddonProductSpecs,
	polarProductsApi,
	productPlan,
	runCli,
	runPlanAddonProducts,
} from "./plan-addon-products";

const specs = planAddonProductSpecs();
const bySlug = (slug: string) => {
	const spec = specs.find((item) => item.slug === slug);
	if (!spec) {
		throw new Error(`no ${slug}`);
	}
	return spec;
};

function fakeApi(existing: Map<string, ExistingProduct>) {
	const created: AddonProductSpec[] = [];
	const api: AddonProductsApi = {
		create(spec) {
			created.push(spec);
			return Promise.resolve({ id: `prod_${created.length}` });
		},
		existing: () => Promise.resolve(new Map(existing)),
	};
	return { api, created };
}

describe("planAddonProductSpecs", () => {
	test("one extra memory product and one per sellable plan and price zone", () => {
		expect(specs).toHaveLength(
			1 + SELLABLE_PLAN_LIST.length * PRICE_ZONE_LIST.length
		);
		expect(new Set(specs.map((spec) => spec.key)).size).toBe(specs.length);
		expect(new Set(specs.map((spec) => spec.slug)).size).toBe(specs.length);
	});

	test("prices come from the code's price table", () => {
		expect(bySlug("extra-memory").pricePerSeatCents).toBe(
			extraMemoryMonthlyCentsPerGb()
		);
		expect(extraMemoryMonthlyCentsPerGb()).toBe(549);
		const { spark } = PLANS;
		for (const location of ["hel1", "ash", "sin"] as const) {
			const spec = bySlug(extraServerProductSlug(spark, location));
			expect(spec.pricePerSeatCents).toBe(
				extraServerMonthlyCents(spark, location)
			);
		}
		expect(bySlug("extra-server-spark").pricePerSeatCents).toBe(
			extraServerMonthlyCents(spark, "hel1")
		);
	});
});

describe("productPlan", () => {
	test("without Polar every product is to create", () => {
		const lines = productPlan(specs, null);
		expect(lines.every((line) => line.action === "create")).toBe(true);
	});

	test("finds products by key and flags a different price", () => {
		const memory = bySlug("extra-memory");
		const spark = bySlug("extra-server-spark");
		const lines = productPlan(
			[memory, spark],
			new Map([
				[memory.key, { id: "prod_mem", seatPrices: [549] }],
				[spark.key, { id: "prod_spark", seatPrices: [1] }],
			])
		);
		expect(lines.map((line) => [line.action, line.id])).toEqual([
			["exists", "prod_mem"],
			["price differs", "prod_spark"],
		]);
	});
});

describe("runPlanAddonProducts", () => {
	test("a dry run writes nothing", async () => {
		const { api, created } = fakeApi(new Map());
		const result = await runPlanAddonProducts({ api, apply: false });
		expect(created).toEqual([]);
		expect(result.exitCode).toBe(0);
		expect(result.lines.every((line) => line.action === "create")).toBe(true);
	});

	test("apply creates only what is missing, and a rerun creates nothing", async () => {
		const memory = bySlug("extra-memory");
		const existing = new Map([
			[memory.key, { id: "prod_mem", seatPrices: [549] }],
		]);
		const { api, created } = fakeApi(existing);
		const first = await runPlanAddonProducts({ api, apply: true });
		expect(created).toHaveLength(specs.length - 1);
		expect(created.some((spec) => spec.key === memory.key)).toBe(false);
		for (const line of first.lines) {
			existing.set(line.spec.key, {
				id: line.id ?? "",
				seatPrices: [line.spec.pricePerSeatCents],
			});
		}
		const again = fakeApi(existing);
		const second = await runPlanAddonProducts({ api: again.api, apply: true });
		expect(again.created).toEqual([]);
		expect(second.lines.every((line) => line.action === "exists")).toBe(true);
		expect(formatLines(second.lines)).toContain('"extra-memory":"prod_mem"');
	});

	test("a different price exits 1 and is not changed", async () => {
		const memory = bySlug("extra-memory");
		const { api, created } = fakeApi(
			new Map([[memory.key, { id: "prod_mem", seatPrices: [499] }]])
		);
		const result = await runPlanAddonProducts({
			api,
			apply: true,
			specs: [memory],
		});
		expect(result.exitCode).toBe(1);
		expect(created).toEqual([]);
	});
});

describe("CLI", () => {
	test("dry run is the default; apply needs an explicit server", () => {
		expect(parseArgs([])).toEqual({ apply: false, server: null });
		expect(() => parseArgs(["--apply"])).toThrow("--server");
		expect(parseArgs(["--server", "sandbox", "--apply"])).toEqual({
			apply: true,
			server: "sandbox",
		});
		expect(() => parseArgs(["--server", "live"])).toThrow();
		expect(() => parseArgs(["--force"])).toThrow("Unknown argument");
	});

	test("without a token the dry run prints the plan and calls nothing", async () => {
		const fetcher: FetchLike = () => {
			throw new Error("no network in a dry run without a token");
		};
		const result = await runCli({ argv: [], env: {}, fetcher });
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain("Polar not read");
		expect(result.output).toContain("extra-server-spark");
		await expect(
			runCli({ argv: ["--server", "sandbox", "--apply"], env: {}, fetcher })
		).rejects.toThrow("POLAR_ACCESS_TOKEN");
	});
});

const PAGE_ONE = {
	items: [
		{
			id: "prod_a",
			metadata: { alchemyKey: "plan-addon:extra-memory" },
			prices: [
				{
					amount_type: "seat_based",
					seat_tiers: { tiers: [{ price_per_seat: 549 }] },
				},
				{ amount_type: "fixed", is_archived: true },
			],
		},
	],
	pagination: { max_page: 2 },
};

describe("polarProductsApi", () => {
	test("lists every page and creates a seat-based monthly product", async () => {
		const calls: {
			body?: string;
			headers?: Record<string, string>;
			method?: string;
			url: string;
		}[] = [];
		const fetcher: FetchLike = (url, init) => {
			calls.push({
				body: init?.body,
				headers: init?.headers,
				method: init?.method,
				url,
			});
			let body: unknown = { id: "prod_new" };
			if (url.includes("page=1")) {
				body = PAGE_ONE;
			} else if (url.includes("page=2")) {
				body = { items: [{ id: "prod_other" }], pagination: { max_page: 2 } };
			}
			return Promise.resolve({
				json: () => Promise.resolve(body),
				ok: true,
				status: 200,
			});
		};
		const api = polarProductsApi({ fetcher, server: "sandbox", token: "t" });
		const existing = await api.existing();
		expect([...existing]).toEqual([
			["plan-addon:extra-memory", { id: "prod_a", seatPrices: [549] }],
		]);
		expect(
			calls.every((call) => call.url.startsWith("https://sandbox-api."))
		).toBe(true);
		const created = await api.create(bySlug("extra-server-spark"));
		expect(created).toEqual({ id: "prod_new" });
		const sent = JSON.parse(calls.at(-1)?.body ?? "{}");
		expect(calls.at(-1)?.method).toBe("POST");
		expect(sent.recurring_interval).toBe("month");
		// The two reads and the create ask for the pinned Polar API version.
		expect(calls.map((call) => call.headers?.["Polar-Version"])).toEqual([
			"2026-10",
			"2026-10",
			"2026-10",
		]);
		expect(sent.metadata.alchemyKey).toBe("plan-addon:extra-server:spark:eu");
		expect(sent.prices[0].amount_type).toBe("seat_based");
		expect(sent.prices[0].tax_behavior).toBe("exclusive");
		expect(sent.prices[0].seat_tiers.tiers[0].price_per_seat).toBe(
			extraServerMonthlyCents(PLANS.spark, "hel1")
		);
	});

	test("a Polar error stops the run", async () => {
		const fetcher: FetchLike = () =>
			Promise.resolve({
				json: () => Promise.resolve({}),
				ok: false,
				status: 401,
			});
		const api = polarProductsApi({ fetcher, server: "sandbox", token: "t" });
		await expect(api.existing()).rejects.toThrow("401");
	});
});
