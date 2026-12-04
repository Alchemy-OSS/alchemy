/**
 * Security PW2: `PRICE_WATCH_POLAR_WRITE` is off unless it is exactly "1",
 * and while it is off no price watch call that changes Polar reaches the
 * SDK. The held steps themselves (pending version, notice move, unmapped
 * products) are in price-watch-job.test.ts and price-watch-notices.test.ts.
 */
import { describe, expect, it } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { SELLABLE_PLAN_LIST } from "@alchemy/shared/plans";
import { type PriceBook, SEED_PRICE_BOOK } from "@alchemy/shared/price-book";

import { loadConfig } from "../src/config";
import { polarCatalogFor } from "../src/price-watch/polar-catalog";
import { syncPolarCatalog } from "../src/price-watch/polar-sync";
import {
	gatePolarWrites,
	POLAR_WRITE_OFF,
	PRICE_WATCH_POLAR_WRITE_ENV,
} from "../src/price-watch/polar-write";
import { priceWatchPolar } from "../src/price-watch/wiring";
import { fakePolar, memoryCatalogIds } from "./helpers/price-watch-fakes";

/** What varlock hands `loadConfig` for a deploy with live billing. */
const env = (overrides: Record<string, unknown>) =>
	({
		BETTER_AUTH_SECRET: "s".repeat(32),
		BETTER_AUTH_URL: "https://api.example.com",
		BILLING_MODE: "usage",
		CORS_ORIGIN: "https://app.example.com",
		DATABASE_URL: "mongodb://localhost/test",
		HCLOUD_TOKEN: "hcloud-token",
		MAX_SERVERS_PER_USER: 5,
		NODE_ENV: "production",
		POLAR_ACCESS_TOKEN: "polar-access",
		POLAR_PRODUCTS: "{}",
		POLAR_SERVER: "production",
		POLAR_SUCCESS_URL: "https://app.example.com/dashboard",
		POLAR_WEBHOOK_SECRET: "polar-webhook",
		PROVISIONER_DRIVER: "alchemy",
		...overrides,
	}) as never;

const WRITES = [
	"meters.create",
	"products.create",
	"products.update",
	"subscriptions.update",
];

/** The Polar SDK calls the price watch can make, recorded by name. */
function fakeSdk() {
	const calls: string[] = [];
	const record =
		<T>(name: string, result: () => T) =>
		(): Promise<T> => {
			calls.push(name);
			return Promise.resolve(result());
		};
	let created = 0;
	const next = (prefix: string) => () => {
		created += 1;
		return { id: `${prefix}_${created}` };
	};
	const client = {
		meters: { create: record("meters.create", next("meter")) },
		products: {
			create: record("products.create", next("prod")),
			get: record("products.get", () => ({ prices: [] })),
			update: record("products.update", () => ({})),
		},
		subscriptions: {
			get: record("subscriptions.get", () => ({
				currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
			})),
			update: record("subscriptions.update", () => ({})),
		},
	};
	return { calls, client: client as unknown as PolarClient };
}

const raisedSpark: PriceBook = {
	...structuredClone(SEED_PRICE_BOOK),
	plans: {
		...structuredClone(SEED_PRICE_BOOK.plans),
		spark: {
			priceHibernatedHourlyCents:
				SEED_PRICE_BOOK.plans.spark?.priceHibernatedHourlyCents ?? 0,
			priceHourlyCents: 6,
			priceMonthlyCents: 3199,
		},
	},
	publishedAt: "2026-12-01T06:00:00.000Z",
	version: 1,
};

describe("PRICE_WATCH_POLAR_WRITE (config)", () => {
	it("is off in a production deploy with live billing that does not set it", () => {
		const config = loadConfig(env({}));
		expect(config.billingMode).toBe("usage");
		expect(config.polarServer).toBe("production");
		expect(config.priceWatchPolarWrite).toBe(false);
	});

	it('turns on only for exactly "1"', () => {
		for (const value of [1, "1", " 1 "]) {
			expect(
				loadConfig(env({ [PRICE_WATCH_POLAR_WRITE_ENV]: value }))
					.priceWatchPolarWrite
			).toBe(true);
		}
		for (const value of [0, "0", "", "true", "yes", "on", "TRUE", 2, "11"]) {
			expect(
				loadConfig(env({ [PRICE_WATCH_POLAR_WRITE_ENV]: value }))
					.priceWatchPolarWrite
			).toBe(false);
		}
	});
});

describe("gatePolarWrites", () => {
	it("refuses every write before it reaches Polar and lets the reads through", async () => {
		const polar = fakePolar();
		polar.periodEnds.set("sub_1", new Date("2027-01-01T00:00:00.000Z"));
		const gated = gatePolarWrites(polar, false);
		const meter = { clauses: [], key: "meter:minimum", name: "m", sumOf: "x" };
		for (const write of [
			() => gated.createMeter(meter),
			() => gated.createProduct({ key: "plan:spark", name: "p", prices: [] }),
			() => gated.replaceProductPrices("prod_1", []),
			() => gated.moveToCurrentPrice("sub_1", "prod_1"),
		]) {
			await expect(write()).rejects.toThrow(POLAR_WRITE_OFF);
		}
		expect(polar.calls).toEqual([]);
		expect(polar.products.size).toBe(0);
		expect(polar.meters.size).toBe(0);
		expect(polar.moves).toEqual([]);

		expect(await gated.getProductPrices("prod_1")).toEqual([]);
		expect(await gated.subscriptionPeriodEnd("sub_1")).toEqual(
			new Date("2027-01-01T00:00:00.000Z")
		);
		expect(polar.calls).toEqual(["getProductPrices", "subscriptionPeriodEnd"]);
	});

	it("hands the api back unchanged when writes are on", () => {
		const polar = fakePolar();
		expect(gatePolarWrites(polar, true)).toBe(polar);
	});
});

describe("the price watch's Polar client (wiring)", () => {
	it("is absent without a Polar access token", () => {
		expect(priceWatchPolar(null, true, memoryCatalogIds())).toBeNull();
	});

	it("off: a catalog sync, a reprice and a subscription move send no write to the SDK", async () => {
		const sdk = fakeSdk();
		const polar = priceWatchPolar(sdk.client, false, memoryCatalogIds());
		expect(polar?.write).toBe(false);
		if (!polar) {
			throw new Error("expected a Polar client");
		}
		for (const mode of ["usage", "subscription"] as const) {
			await expect(
				syncPolarCatalog(polarCatalogFor(SEED_PRICE_BOOK, mode), {
					api: polar.api,
					ids: polar.ids,
					products: {},
				})
			).rejects.toThrow(POLAR_WRITE_OFF);
		}
		await expect(
			syncPolarCatalog(polarCatalogFor(raisedSpark, "subscription"), {
				api: polar.api,
				ids: polar.ids,
				products: { spark: "prod_hand_spark" },
			})
		).rejects.toThrow(POLAR_WRITE_OFF);
		await expect(
			polar.api.moveToCurrentPrice("sub_1", "prod_hand_spark")
		).rejects.toThrow(POLAR_WRITE_OFF);
		expect(await polar.api.subscriptionPeriodEnd("sub_1")).toEqual(
			new Date("2027-01-01T00:00:00.000Z")
		);

		expect(sdk.calls.filter((call) => WRITES.includes(call))).toEqual([]);
		expect(sdk.calls).toEqual(["products.get", "subscriptions.get"]);
		expect((await polar.ids.all()).size).toBe(0);
	});

	it("on: the same steps create the meters and products, replace the price and move the subscription", async () => {
		const sdk = fakeSdk();
		const ids = memoryCatalogIds();
		const polar = priceWatchPolar(sdk.client, true, ids);
		expect(polar?.write).toBe(true);
		if (!polar) {
			throw new Error("expected a Polar client");
		}
		const usage = polarCatalogFor(SEED_PRICE_BOOK, "usage");
		const created = await syncPolarCatalog(usage, {
			api: polar.api,
			ids: polar.ids,
			products: {},
		});
		expect(created.createdProducts).toHaveLength(SELLABLE_PLAN_LIST.length);
		expect(created.createdMeters).toHaveLength(usage.meters.length);
		expect(sdk.calls.filter((call) => call === "meters.create")).toHaveLength(
			usage.meters.length
		);
		expect(sdk.calls.filter((call) => call === "products.create")).toHaveLength(
			SELLABLE_PLAN_LIST.length
		);

		const repriced = await syncPolarCatalog(
			polarCatalogFor(raisedSpark, "usage"),
			{ api: polar.api, ids: polar.ids, products: {} }
		);
		expect(repriced.updatedProducts).toContain("plan:spark");
		expect(sdk.calls).toContain("products.update");

		await polar.api.moveToCurrentPrice(
			"sub_1",
			ids.entries.get("plan:spark") ?? ""
		);
		expect(sdk.calls.at(-1)).toBe("subscriptions.update");
	});
});
