import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { UsageRecordFields } from "@alchemy/db/models/usage-record.model";
import { planInLocation } from "@alchemy/shared/location-prices";
import { PLANS } from "@alchemy/shared/plans";
import { Types } from "mongoose";

import { BillingService } from "../src/billing/service";
import { usageEvents } from "../src/billing/usage";
import { recordCents } from "../src/billing/usage-minimum";
import { bucketZone, usageEventName } from "../src/billing/usage-zones";
import { noticeLines } from "../src/price-watch/notice-terms";
import { subscriptionRefs } from "../src/price-watch/subscribers";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { memoryUnpaidInvoices } from "./helpers/unpaid-invoices";

/** Every plan product per price zone, as the Polar sync maps them. */
const PRODUCTS = {
	blaze: "prod_blaze",
	"blaze-sin": "prod_blaze_sin",
	"blaze-us": "prod_blaze_us",
	ember: "prod_ember",
	"ember-sin": "prod_ember_sin",
	"ember-us": "prod_ember_us",
	spark: "prod_spark",
	"spark-sin": "prod_spark_sin",
	"spark-us": "prod_spark_us",
};

function makeBilling(mode: "subscription" | "usage") {
	const calls: { args: unknown; method: string }[] = [];
	const polar = {
		checkouts: {
			create: (args: unknown) => {
				calls.push({ args, method: "checkouts.create" });
				return Promise.resolve({ id: "chk_1", url: "https://polar.test/c" });
			},
		},
		subscriptions: {
			update: (args: unknown) => {
				calls.push({ args, method: "subscriptions.update" });
				return Promise.resolve({});
			},
		},
	} as unknown as PolarClient;
	const billing = new BillingService({
		mode,
		polar,
		products: PRODUCTS,
		queue: new JobQueue(),
		store: new ServerStore(new ServerBus(), { dnsZone: null }),
		successUrl: "https://app.test/success",
		unpaidInvoices: memoryUnpaidInvoices(),
	});
	return { billing, calls };
}

const server = (location: string, planId = "spark") =>
	({
		_id: new Types.ObjectId(),
		billing: { mode: "subscription", subscriptionId: "sub_1" },
		location,
		planId,
		slug: "mc-abc",
	}) as unknown as GameServerDoc;

describe("subscription billing: a product per plan and price zone", () => {
	test("each location picks its zone's product (planZoneSlug)", () => {
		const { billing } = makeBilling("subscription");
		expect(billing.productIdForPlan("spark", "nbg1")).toBe("prod_spark");
		expect(billing.productIdForPlan("spark", "hel1")).toBe("prod_spark");
		expect(billing.productIdForPlan("spark", "ash")).toBe("prod_spark_us");
		expect(billing.productIdForPlan("spark", "hil")).toBe("prod_spark_us");
		expect(billing.productIdForPlan("spark", "sin")).toBe("prod_spark_sin");
		// No product mapped for the zone: not for sale there.
		expect(billing.productIdForPlan("colossus", "ash")).toBeNull();
	});

	test("checkout and plan change charge the server's zone", async () => {
		const { billing, calls } = makeBilling("subscription");
		await billing.createCheckout(server("ash"), {
			email: "a@b.c",
			id: "u1",
		});
		const checkout = calls[0]?.args as { products?: string[] } | undefined;
		expect(checkout?.products).toEqual(["prod_spark_us"]);
		await billing.changePlan(server("sin"), PLANS.ember);
		expect(calls[1]).toEqual({
			args: {
				id: "sub_1",
				subscriptionUpdate: {
					productId: "prod_ember_sin",
					prorationBehavior: "prorate",
				},
			},
			method: "subscriptions.update",
		});
	});

	test("a portal upgrade is checked against the zone's prices", () => {
		const { billing } = makeBilling("subscription");
		const covers = (doc: GameServerDoc, productId: string): boolean =>
			(
				billing as unknown as {
					productCoversPlan: (s: GameServerDoc, p: string) => boolean;
				}
			).productCoversPlan(doc, productId);
		// US Medium ($89.99) pays for US Small ($46.99); Europe Medium
		// ($42.99) costs less than US Small under pricing v3, so it does not.
		expect(covers(server("ash"), "prod_ember_us")).toBe(true);
		expect(covers(server("ash"), "prod_ember")).toBe(false);
		// Europe Small ($23.99) never pays for US Small.
		expect(covers(server("ash"), "prod_spark")).toBe(false);
		// Singapore Small ($38.99) does not pay for US Small either.
		expect(covers(server("ash"), "prod_spark_sin")).toBe(false);
		expect(covers(server("nbg1"), "prod_spark_sin")).toBe(true);
	});
});

describe("usage billing: one product per plan, running minutes per zone", () => {
	test("every location uses the plan's usage product", () => {
		const { billing } = makeBilling("usage");
		for (const location of ["nbg1", "ash", "sin"] as const) {
			expect(billing.productIdForPlan("spark", location)).toBe("prod_spark");
		}
	});

	test("running minutes outside Europe have their own event; the rest keeps the Europe one", () => {
		expect(usageEventName("running", "eu")).toBe("gameserver.runtime");
		expect(usageEventName("running", "us")).toBe("gameserver.runtime.us");
		expect(usageEventName("running", "sin")).toBe("gameserver.runtime.sin");
		expect(usageEventName("hibernated", "us")).toBe("gameserver.runtime");
		expect(usageEventName("static_ip", "sin")).toBe("gameserver.runtime");
	});

	type Rec = Parameters<typeof usageEvents>[0];
	const record = {
		_id: "r1",
		attempts: 0,
		inflightMinutesHibernated: null,
		inflightMinutesRunning: null,
		minutesHibernated: 20,
		minutesRunning: 40,
		periodStart: new Date("2026-12-04T10:00:00Z"),
		planId: "spark",
		planScopedIds: true,
		reportedMinutesHibernated: 0,
		reportedMinutesRunning: 0,
		serverId: { toString: () => "s1" },
		userId: "u1",
	} as unknown as Rec;
	const now = new Date("2026-12-04T10:20:00Z");

	test("a US bucket reports running minutes as gameserver.runtime.us, same ids", () => {
		const eu = usageEvents(record, now);
		const us = usageEvents(record, now, "us");
		expect(us.map((event) => [event.name, event.externalId])).toEqual([
			["gameserver.runtime.us", "s1:2026-12-04T10:00:00.000Z:spark:running:40"],
			["gameserver.runtime", "s1:2026-12-04T10:00:00.000Z:spark:hibernated:20"],
		]);
		expect(us[0]?.metadata).toEqual({
			minutes: 40,
			planId: "spark",
			serverId: "s1",
			state: "running",
			zone: "us",
		});
		// Europe events keep the exact shape existing Polar meters count.
		expect(eu[0]).toMatchObject({
			metadata: {
				minutes: 40,
				planId: "spark",
				serverId: "s1",
				state: "running",
			},
			name: "gameserver.runtime",
		});
		expect(eu[0]?.metadata).not.toHaveProperty("zone");
		expect(us[1]).toEqual(eu[1] as (typeof us)[number]);
	});

	test("the monthly minimum counts each bucket at its zone's prices", () => {
		const fields = record as unknown as UsageRecordFields;
		const hourly = (location: "nbg1" | "ash" | "sin") =>
			planInLocation(PLANS.spark, location);
		expect(recordCents(fields)).toBeCloseTo(
			(40 * hourly("nbg1").priceHourlyCents +
				20 * hourly("nbg1").priceHibernatedHourlyCents) /
				60,
			10
		);
		expect(recordCents(fields, "us")).toBeCloseTo(
			(40 * hourly("ash").priceHourlyCents +
				20 * hourly("ash").priceHibernatedHourlyCents) /
				60,
			10
		);
		expect(recordCents(fields, "sin")).toBeGreaterThan(recordCents(fields));
	});

	test("a bucket's zone comes from its server's location", () => {
		const locations = new Map([
			["s1", "ash" as const],
			["s2", "sin" as const],
		]);
		expect(bucketZone(locations, "s1")).toBe("us");
		expect(bucketZone(locations, { toString: () => "s2" })).toBe("sin");
		expect(bucketZone(locations, "gone")).toBe("eu");
	});
});

describe("price notices per zone", () => {
	const ref = (location: string, mode: "subscription" | "usage") =>
		subscriptionRefs({
			_id: { toString: () => "srv1" },
			billing: { mode, subscriptionId: "sub_1" },
			location,
			name: "My server",
			planId: "spark",
			userId: "u1",
		} as never)[0];

	test("a subscription pays its zone's product; usage the plan's", () => {
		expect(ref("nbg1", "subscription")?.productKey).toBe("plan:spark");
		expect(ref("ash", "subscription")?.productKey).toBe("plan:spark:us");
		expect(ref("sin", "subscription")?.productKey).toBe("plan:spark:sin");
		expect(ref("sin", "usage")?.productKey).toBe("plan:spark");
	});

	test("a base price change is noticed at the price the server's location pays", () => {
		const change = {
			field: "priceMonthlyCents",
			id: "spark",
			kind: "plan",
			newCents: 3199,
			oldCents: 2999,
		} as const;
		const lines = (location: string) =>
			noticeLines([change], {
				addonsOn: [],
				location,
				mode: "subscription",
				productKey: "plan:spark",
			}).map((line) => [line.oldCents, line.newCents]);
		expect(lines("nbg1")).toEqual([[2999, 3199]]);
		// Pricing v3: zone caps scale from Helsinki's monthly server price.
		expect(lines("ash")).toEqual([[5899, 6299]]);
		expect(lines("sin")).toEqual([[4899, 5199]]);
	});
});
