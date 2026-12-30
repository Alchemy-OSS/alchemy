import { afterEach, describe, expect, it } from "bun:test";
import { STATIC_IP_ADDON } from "@alchemy/shared/addons";
import { PLANS } from "@alchemy/shared/plans";
import {
	installPriceBook,
	type PriceBook,
	SEED_PRICE_BOOK,
} from "@alchemy/shared/price-book";
import {
	installSalePauses,
	NO_SALE_PAUSES,
	SALE_PAUSED_CODE,
	type SalePauses,
} from "@alchemy/shared/sale-pauses";

import { ApiHttpError } from "../src/lib/errors";
import { HetznerAvailability } from "../src/lib/hetzner-availability";
import {
	assertAddonOnSale,
	assertPlanChangeOnSale,
} from "../src/price-watch/sale-guard";
import { createCatalogRoutes } from "../src/routes/catalog";
import { assertCanSell } from "../src/services/server-rules";
import { createTestApp } from "./helpers/app";

const SPARK_PAUSED_IN_EUROPE: SalePauses = {
	addons: [],
	plans: [{ planId: "spark", zone: "eu" }],
};

const sellDeps = {
	// No Hetzner reader: every plan location counts as in stock.
	availability: new HetznerAvailability(),
	capacity: { blockingResource: () => Promise.resolve(null) },
};

afterEach(() => {
	installSalePauses(NO_SALE_PAUSES);
	installPriceBook(SEED_PRICE_BOOK);
});

async function refusal(run: () => unknown): Promise<ApiHttpError | null> {
	try {
		await run();
		return null;
	} catch (error) {
		if (error instanceof ApiHttpError) {
			return error;
		}
		throw error;
	}
}

describe("sale pauses at the API", () => {
	it("refuses a new server (create, checkout, trial upgrade) of a plan paused in its zone with 409 sale_paused", async () => {
		installSalePauses(SPARK_PAUSED_IN_EUROPE);
		const error = await refusal(() =>
			assertCanSell(sellDeps, {
				location: "hel1",
				plan: PLANS.spark,
				staticIp: false,
			})
		);
		expect(error?.status).toBe(409);
		expect(error?.code).toBe(SALE_PAUSED_CODE);
		expect(error?.message).toContain("Small plan is temporarily unavailable");
		expect(error?.details).toEqual({ location: "hel1", planId: "spark" });
	});

	it("still sells a plan paused in another price zone, and other plans in the paused zone", async () => {
		installSalePauses({
			addons: [],
			plans: [{ planId: "spark", zone: "sin" }],
		});
		expect(
			await refusal(() =>
				assertCanSell(sellDeps, {
					location: "hel1",
					plan: PLANS.spark,
					staticIp: false,
				})
			)
		).toBeNull();
		installSalePauses(SPARK_PAUSED_IN_EUROPE);
		expect(
			await refusal(() =>
				assertCanSell(sellDeps, {
					location: "hel1",
					plan: PLANS.blaze,
					staticIp: false,
				})
			)
		).toBeNull();
	});

	it("lets the owner of a suspended server pay for it again: paused plan, full account", async () => {
		installSalePauses(SPARK_PAUSED_IN_EUROPE);
		const full = {
			...sellDeps,
			capacity: { blockingResource: () => Promise.resolve("servers" as const) },
		};
		const sale = {
			location: "hel1",
			plan: { ...PLANS.spark, sellable: false },
			staticIp: false,
		} as const;
		expect((await refusal(() => assertCanSell(full, sale)))?.code).toBe(
			"plan_not_sellable"
		);
		expect(
			await refusal(() => assertCanSell(full, { ...sale, returning: true }))
		).toBeNull();
	});

	it("refuses a plan change into a paused plan but never touches a server already on it", async () => {
		installSalePauses(SPARK_PAUSED_IN_EUROPE);
		const into = await refusal(() =>
			assertPlanChangeOnSale({ location: "nbg1", planId: "blaze" }, "spark")
		);
		expect(into?.code).toBe(SALE_PAUSED_CODE);
		expect(
			await refusal(() =>
				assertPlanChangeOnSale({ location: "nbg1", planId: "spark" }, "spark")
			)
		).toBeNull();
		expect(
			await refusal(() =>
				assertPlanChangeOnSale({ location: "nbg1", planId: "spark" }, "blaze")
			)
		).toBeNull();
	});

	it("refuses switching on a paused add-on", async () => {
		installSalePauses({ addons: [STATIC_IP_ADDON.id], plans: [] });
		const error = await refusal(() => assertAddonOnSale(STATIC_IP_ADDON));
		expect(error?.status).toBe(409);
		expect(error?.details).toEqual({ addonId: STATIC_IP_ADDON.id });
		installSalePauses(NO_SALE_PAUSES);
		expect(await refusal(() => assertAddonOnSale(STATIC_IP_ADDON))).toBeNull();
	});
});

describe("GET /api/catalog", () => {
	it("serves the live price book and the pause list, and plan prices follow a new book", async () => {
		const app = createCatalogRoutes(
			createTestApp({ billingMode: "subscription" }).deps
		);
		const before = (await (await app.request("/")).json()) as {
			plans: { id: string; priceMonthlyCents: number }[];
			priceBook: PriceBook;
			salePauses: SalePauses;
		};
		expect(before.priceBook.version).toBe(0);
		expect(before.salePauses).toEqual(NO_SALE_PAUSES);

		const book: PriceBook = {
			...structuredClone(SEED_PRICE_BOOK),
			publishedAt: "2026-12-01T06:00:00.000Z",
			version: 1,
		};
		book.plans.spark = {
			priceHibernatedHourlyCents: PLANS.spark.priceHibernatedHourlyCents,
			priceHourlyCents: PLANS.spark.priceHourlyCents,
			priceMonthlyCents: 3199,
		};
		installPriceBook(book);
		installSalePauses(SPARK_PAUSED_IN_EUROPE);
		const after = (await (await app.request("/")).json()) as typeof before;
		expect(after.priceBook.version).toBe(1);
		expect(after.salePauses).toEqual(SPARK_PAUSED_IN_EUROPE);
		expect(
			after.plans.find((plan) => plan.id === "spark")?.priceMonthlyCents
		).toBe(3199);
	});
});
