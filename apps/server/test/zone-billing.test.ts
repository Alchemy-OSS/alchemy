import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { UsageRecordFields } from "@alchemy/db/models/usage-record.model";
import {
	PLANS,
	type PriceZoneId,
	planPricesIn,
	planPricesInZone,
} from "@alchemy/shared/plans";

import { BillingService } from "../src/billing/service";
import { usageEvents } from "../src/billing/usage";
import { recordCents } from "../src/billing/usage-minimum";
import { zoneOfLocation } from "../src/billing/usage-zone";
import {
	planProductId,
	productPaysForPlan,
} from "../src/billing/zone-products";
import { JobQueue } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";

/** Every plan product a Polar setup per zone has (`polarSlugIn`). */
const PRODUCTS = {
	blaze: "prod_blaze",
	"blaze-sin": "prod_blaze_sin",
	"blaze-us": "prod_blaze_us",
	ember: "prod_ember",
	"ember-sin": "prod_ember_sin",
	"ember-us": "prod_ember_us",
	spark: "prod_spark",
	"spark-us": "prod_spark_us",
};

type Rec = Parameters<typeof usageEvents>[0];
const now = new Date("2026-12-01T10:20:00Z");
const bucket = (zone: PriceZoneId | null, minutesRunning = 60): Rec =>
	({
		_id: "r1",
		attempts: 0,
		inflightMinutesHibernated: null,
		inflightMinutesRunning: null,
		minutesHibernated: 0,
		minutesRunning,
		periodStart: new Date("2026-12-01T10:00:00Z"),
		planId: "ember",
		planScopedIds: true,
		reportedMinutesHibernated: 0,
		reportedMinutesRunning: 0,
		serverId: { toString: () => "s1" },
		userId: "u1",
		zone,
	}) as unknown as Rec;

describe("usage billing per price zone", () => {
	test("every runtime event carries its zone, and zoned buckets get zoned ids", () => {
		const [sin] = usageEvents(bucket("sin"), now);
		expect(sin).toMatchObject({
			externalId: "s1:2026-12-01T10:00:00.000Z:ember:sin:running:60",
			metadata: { minutes: 60, planId: "ember", state: "running", zone: "sin" },
		});
		const [us] = usageEvents(bucket("us"), now);
		expect(us?.metadata.zone).toBe("us");
		expect(us?.externalId).toContain(":ember:us:running:");
		const [eu] = usageEvents(bucket("eu"), now);
		expect(eu?.metadata.zone).toBe("eu");
		expect(eu?.externalId).toBe(
			"s1:2026-12-01T10:00:00.000Z:ember:eu:running:60"
		);
		// Europe buckets from before zones keep their ids (resends dedupe).
		const [legacy] = usageEvents(bucket(null), now);
		expect(legacy?.externalId).toBe(
			"s1:2026-12-01T10:00:00.000Z:ember:running:60"
		);
		expect(legacy?.metadata.zone).toBe("eu");
	});

	test("a Singapore and a US server are billed at their zone prices", () => {
		const record = (zone: PriceZoneId | null) =>
			({
				minutesHibernated: 0,
				minutesRunning: 60,
				planId: "ember",
				userId: "u",
				zone,
			}) as Pick<
				UsageRecordFields,
				"minutesHibernated" | "minutesRunning" | "planId" | "userId" | "zone"
			>;
		expect(recordCents(record("sin"))).toBeCloseTo(
			planPricesInZone(PLANS.ember, "sin").priceHourlyCents,
			10
		);
		expect(recordCents(record("us"))).toBeCloseTo(
			planPricesIn(PLANS.ember, "ash").priceHourlyCents,
			10
		);
		expect(recordCents(record(null))).toBe(PLANS.ember.priceHourlyCents);
		expect(recordCents(record("us"))).toBeGreaterThan(
			recordCents(record("sin"))
		);
	});

	test("buckets take the zone of the server's location", () => {
		expect(zoneOfLocation("hel1")).toBe("eu");
		expect(zoneOfLocation("sin")).toBe("sin");
		expect(zoneOfLocation("hil")).toBe("us");
		expect(zoneOfLocation("mars")).toBeUndefined();
	});
});

describe("subscription billing per price zone", () => {
	test("a plan's product is the one of the server's zone", () => {
		expect(planProductId(PRODUCTS, "ember", "fsn1")).toBe("prod_ember");
		expect(planProductId(PRODUCTS, "ember", "sin")).toBe("prod_ember_sin");
		expect(planProductId(PRODUCTS, "ember", "hil")).toBe("prod_ember_us");
		// A zone without its product configured cannot be bought.
		expect(planProductId(PRODUCTS, "spark", "sin")).toBeNull();
		expect(planProductId(PRODUCTS, "nope", "fsn1")).toBeNull();
	});

	test("only a product of the server's own zone, at least as dear, pays for it", () => {
		const usEmber = { location: "ash" as const, planId: "ember" };
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_blaze_us")).toBe(true);
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_ember_us")).toBe(true);
		// The Europe product is cheaper: it never pays for a US server.
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_ember")).toBe(false);
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_blaze_sin")).toBe(false);
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_spark_us")).toBe(false);
		expect(productPaysForPlan(PRODUCTS, usEmber, "prod_unknown")).toBe(false);
	});

	const polarCalls: { args: unknown; method: string }[] = [];
	const polar = {
		checkouts: {
			create: (args: unknown) => {
				polarCalls.push({ args, method: "checkouts.create" });
				return Promise.resolve({ id: "chk", url: "https://polar.test/chk" });
			},
		},
		subscriptions: {
			update: (args: unknown) => {
				polarCalls.push({ args, method: "subscriptions.update" });
				return Promise.resolve({});
			},
		},
	} as unknown as PolarClient;
	const billing = new BillingService({
		mode: "subscription",
		polar,
		products: PRODUCTS,
		queue: new JobQueue(),
		store: new ServerStore(new ServerBus(), { dnsZone: null }),
		successUrl: "https://app.test/done",
	});
	const user = { email: "a@b.test", id: "user-1", name: "A" };

	test("checkout picks the plan's product in the server's zone", async () => {
		polarCalls.length = 0;
		for (const [location, product] of [
			["nbg1", "prod_ember"],
			["sin", "prod_ember_sin"],
			["hil", "prod_ember_us"],
		] as const) {
			await billing.createCheckout(
				{ _id: "s1" as never, location, planId: "ember", slug: "castle" },
				user
			);
			const args = polarCalls.at(-1)?.args as
				| { products: string[] }
				| undefined;
			expect(args?.products).toEqual([product]);
		}
		await expect(
			billing.createCheckout(
				{
					_id: "s1" as never,
					location: "sin",
					planId: "spark",
					slug: "castle",
				},
				user
			)
		).rejects.toThrow("spark");
	});

	test("a plan change keeps the server's zone", async () => {
		polarCalls.length = 0;
		const server = {
			_id: { toString: () => "s1" },
			billing: { mode: "subscription", subscriptionId: "sub_1" },
			location: "sin",
			planId: "ember",
		} as unknown as GameServerDoc;
		expect(await billing.changePlan(server, PLANS.blaze)).toEqual({
			updated: true,
		});
		expect(polarCalls).toEqual([
			{
				args: {
					id: "sub_1",
					subscriptionUpdate: expect.objectContaining({
						productId: "prod_blaze_sin",
					}),
				},
				method: "subscriptions.update",
			},
		]);
	});
});
