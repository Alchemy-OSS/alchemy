import { describe, expect, it } from "bun:test";
import type { ClientCapability } from "@alchemy/shared/api";
import type { PlanAvailabilityResponse } from "@alchemy/shared/availability";
import {
	type Plan,
	plansWith,
	SELLABLE_PLAN_LIST,
} from "@alchemy/shared/plans";
import { V9_PLANS } from "@alchemy/shared/plans-v9";
import { type PriceBook, SEED_PRICE_BOOK } from "@alchemy/shared/price-book";

import { plansForClient } from "../src/lib/client-capabilities";
import { ApiHttpError } from "../src/lib/errors";
import { polarCatalogFor } from "../src/price-watch/polar-catalog";
import { PaidHostRoutedDriver } from "../src/provisioner/drivers/paid-host-router";
import type {
	DriverContext,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import { zonePlansOf } from "../src/services/open-locations";
import type { PaidHostPlacer } from "../src/services/paid-host-placement";
import { assertCanSell, type SellDeps } from "../src/services/server-rules";

/**
 * Plans v9 (issue #4) as the API handles them once `PLANS_V9_ON_SALE` is
 * on: the pieces take the plans as input, so the switch stays off here.
 */

const ON = plansWith(true);
const V9_LIST: Plan[] = Object.values(V9_PLANS);

const HOST = {
	location: "nbg1",
	placedAt: new Date("2026-12-21T12:00:00.000Z"),
	provider: "hetzner-cloud",
} as const;

/** A placer whose hosts have room, or none. */
const placerWith = (host: typeof HOST | null) =>
	({ place: () => Promise.resolve(host) }) as unknown as PaidHostPlacer;

const sellDeps = (host: typeof HOST | null): SellDeps => ({
	availability: {
		availability: () =>
			Promise.resolve({
				checkedAt: null,
				plans: { medium: ["hel1"], spark: ["hel1"], titan: ["hel1"] },
				source: "static",
			} satisfies PlanAvailabilityResponse),
	},
	capacity: { blockingResource: () => Promise.resolve(null) },
	paidHosts: { placer: placerWith(host) },
});

async function refusalCode(
	deps: SellDeps,
	plan: Plan,
	extraServer = false
): Promise<string | null> {
	try {
		await assertCanSell(deps, {
			extraServer,
			location: "hel1",
			plan,
			skipCapacity: true,
			staticIp: false,
		});
		return null;
	} catch (error) {
		if (error instanceof ApiHttpError) {
			return error.code;
		}
		throw error;
	}
}

describe("plans v9 in the catalog", () => {
	it("lists them only for clients that parse their ids", () => {
		const ids = (...capabilities: ClientCapability[]) =>
			plansForClient(Object.values(ON), new Set(capabilities)).map(
				(plan) => plan.id
			);
		expect(ids("plans-v5", "plans-v9")).toHaveLength(Object.keys(ON).length);
		expect(ids("plans-v5")).toContain("colossus");
		expect(ids("plans-v5")).not.toContain("small");
		expect(ids()).not.toContain("colossus");
		expect(ids()).not.toContain("small");
	});
});

describe("plans v9 at Polar", () => {
	it("needs one product per plan, whatever the zone", () => {
		const book: PriceBook = {
			...SEED_PRICE_BOOK,
			plans: {
				...SEED_PRICE_BOOK.plans,
				...Object.fromEntries(
					V9_LIST.map((plan) => [
						plan.id,
						{
							priceHibernatedHourlyCents: plan.priceHibernatedHourlyCents,
							priceHourlyCents: plan.priceHourlyCents,
							priceMonthlyCents: plan.priceMonthlyCents,
						},
					])
				),
			},
		};
		const products = polarCatalogFor(book, "subscription", V9_LIST)
			.products.filter((product) => product.key.startsWith("plan:"))
			.map(({ key, prices, slug }) => ({ key, prices, slug }));
		expect(products).toEqual(
			V9_LIST.map((plan) => ({
				key: `plan:${plan.id}`,
				prices: [{ amountCents: plan.priceMonthlyCents, kind: "fixed" }],
				slug: plan.id,
			}))
		);
	});

	it("a zone outside Europe opens without a product for Extra Large", () => {
		for (const serverCloud of ["azure", "hetzner"] as const) {
			expect(
				zonePlansOf({ serverCloud }, V9_LIST)
					.map((plan) => plan.id)
					.sort()
			).toEqual(["large", "medium", "medium-plus", "small"]);
		}
		expect(zonePlansOf({ serverCloud: "hetzner" })).toEqual(SELLABLE_PLAN_LIST);
	});
});

describe("selling with plans v9 on sale", () => {
	it("sells a v9 plan only while a paid host has room", async () => {
		expect(await refusalCode(sellDeps(HOST), ON.medium)).toBeNull();
		expect(await refusalCode(sellDeps(null), ON.medium)).toBe(
			"capacity_unavailable"
		);
		const noHosts = { ...sellDeps(HOST), paidHosts: undefined };
		expect(await refusalCode(noHosts, ON.medium)).toBe("capacity_unavailable");
	});

	it("closes the older plans to new servers but not to extra servers", async () => {
		const deps = sellDeps(null);
		expect(await refusalCode(deps, ON.spark)).toBe("plan_not_sellable");
		expect(await refusalCode(deps, ON.spark, true)).toBeNull();
		expect(await refusalCode(deps, ON.titan, true)).toBe("plan_not_sellable");
	});
});

describe("a v9 server runs only on a paid host", () => {
	const fakeDriver = (name: ProvisionDriver["name"]) => {
		const runs: string[] = [];
		const driver: ProvisionDriver = {
			name,
			run: (ctx) => {
				runs.push(ctx.action);
				return Promise.resolve({});
			},
		};
		return { driver, runs };
	};

	const context = (action: DriverContext["action"]): DriverContext => {
		const server = {
			billing: { mode: "subscription" },
			host: null,
			location: "hel1",
			planId: "medium",
		} as unknown as DriverServer;
		return {
			action,
			agentToken: "token",
			log: () => undefined,
			scope: null,
			server,
			signal: new AbortController().signal,
			updateServer: (fields: Partial<DriverServer>) => {
				Object.assign(server, fields);
				return Promise.resolve();
			},
			waitForAgent: () => Promise.resolve(true),
		} as unknown as DriverContext;
	};

	it("is placed at its first deploy when payment found no host", async () => {
		const platform = fakeDriver("azure");
		const hetzner = fakeDriver("hetzner");
		const router = new PaidHostRoutedDriver(
			platform.driver,
			{ "hetzner-cloud": hetzner.driver },
			placerWith(HOST)
		);
		await router.run(context("deploy"));
		expect(hetzner.runs).toEqual(["deploy"]);
		expect(platform.runs).toEqual([]);
	});

	it("never falls back to the platform's cloud", async () => {
		const platform = fakeDriver("azure");
		const router = new PaidHostRoutedDriver(
			platform.driver,
			{},
			placerWith(null)
		);
		await expect(router.run(context("deploy"))).rejects.toThrow(
			"No host has room for this plan right now"
		);
		expect(platform.runs).toEqual([]);
		await router.run(context("destroy"));
		expect(platform.runs).toEqual(["destroy"]);
	});
});
