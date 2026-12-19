import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseValueOvhEnabled, VALUE_OVH_ENV } from "../src/config-ovh";
import {
	MemoryValueCapacityStore,
	ValueCapacity,
} from "../src/services/value-capacity";
import {
	OVH_STOCK_TTL_MS,
	OvhOrderRefused,
	type OvhVpsOrderRequest,
	OvhVpsStock,
	orderOvhVps,
	ovhVpsStockUrl,
	paymentCleared,
} from "../src/services/value-ovh";

/**
 * Issue #99: OVH VPS as a read-only Value stock source, off by default.
 * Only OVH's public stock answer is read (fetch is mocked here: no live
 * calls), a failed read is out of stock, and an order only ever runs after
 * the customer's payment has cleared (the order client is a mock).
 */

type Answer = { body: unknown; status: number } | "network-down";

const fakeFetch = (answers: Record<string, Answer>) => {
	const urls: string[] = [];
	const fetchFn = ((input: string | URL | Request) => {
		const url = String(input);
		urls.push(url);
		const parsed = new URL(url);
		const key = `${parsed.searchParams.get("ovhSubsidiary")}:${parsed.searchParams.get("planCode")}`;
		const answer = answers[key] ?? { body: { datacenters: [] }, status: 200 };
		if (answer === "network-down") {
			return Promise.reject(new Error("network down"));
		}
		return Promise.resolve(
			new Response(JSON.stringify(answer.body), {
				headers: { "content-type": "application/json" },
				status: answer.status,
			})
		);
	}) as typeof fetch;
	return { fetchFn, urls };
};

const ANSWERS: Record<string, Answer> = {
	"FR:vps-2027-model1": {
		body: {
			datacenters: [
				{ datacenter: "GRA", linuxStatus: "available" },
				{ datacenter: "EU-WEST-RBX", linuxStatus: "out-of-stock" },
				{ datacenter: "SBG", linuxStatus: "out-of-stock" },
			],
		},
		status: 200,
	},
	"SG:vps-2027-model1": { body: { message: "unavailable" }, status: 503 },
	"US:vps-2027-model1": "network-down",
};

describe("OVH VPS stock (issue #99)", () => {
	test("reads the public stock answer of each subsidiary on its own API", () => {
		expect(ovhVpsStockUrl("SG", "vps-2027-model1")).toBe(
			"https://ca.api.ovh.com/1.0/vps/order/rule/datacenter?ovhSubsidiary=SG&planCode=vps-2027-model1"
		);
		expect(ovhVpsStockUrl("FR", "vps-2027-model2")).toStartWith(
			"https://eu.api.ovh.com/1.0/vps/order/rule/datacenter?"
		);
		expect(ovhVpsStockUrl("US", "vps-2027-model2")).toStartWith(
			"https://api.us.ovhcloud.com/1.0/vps/order/rule/datacenter?"
		);
	});

	test("in stock: available only; sold out, an HTTP error and a failed call are out of stock", async () => {
		const { fetchFn, urls } = fakeFetch(ANSWERS);
		const stock = new OvhVpsStock({ fetchFn });
		expect(await stock.inStockFor("spark")).toEqual(new Set(["GRA"]));
		expect(urls).toHaveLength(3);
		// Only the read-only stock path, never an order, cart or checkout.
		for (const url of urls) {
			expect(new URL(url).pathname).toBe("/1.0/vps/order/rule/datacenter");
		}
	});

	test("a read that hangs is out of stock", async () => {
		const fetchFn = ((_input: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new Error("timed out"))
				);
			})) as unknown as typeof fetch;
		const stock = new OvhVpsStock({ fetchFn, timeoutMs: 20 });
		expect([...(await stock.inStockFor("spark"))]).toEqual([]);
	});

	test("a read is kept five minutes", async () => {
		let now = 1_000_000;
		const { fetchFn, urls } = fakeFetch(ANSWERS);
		const stock = new OvhVpsStock({ fetchFn, now: () => now });
		await stock.inStockFor("spark");
		now += OVH_STOCK_TTL_MS - 1;
		await stock.inStockFor("spark");
		expect(urls).toHaveLength(3);
		now += 1;
		await stock.inStockFor("spark");
		expect(urls).toHaveLength(6);
	});

	test("a plan without a VPS model reads nothing", async () => {
		const { fetchFn, urls } = fakeFetch(ANSWERS);
		expect(await new OvhVpsStock({ fetchFn }).inStockFor("blaze")).toEqual(
			new Set()
		);
		expect(urls).toEqual([]);
	});

	test("the Value stock answer names the OVH datacenter only while OVH is on", async () => {
		const options = {
			now: () => new Date("2026-12-19T12:00:00Z"),
			openLocations: () =>
				["westeurope", "southeastasia", "japaneast"] as const,
			readSpotPrices: () => Promise.resolve(new Map<string, number>()),
			store: new MemoryValueCapacityStore(),
		};
		const off = await new ValueCapacity({ ...options }).stock();
		expect(off.stock.every((entry) => entry.ovhVps === undefined)).toBe(true);

		const { fetchFn } = fakeFetch(ANSWERS);
		const on = await new ValueCapacity({
			...options,
			ovh: new OvhVpsStock({ fetchFn }),
		}).stock();
		const small = (location: string) =>
			on.stock.find(
				(entry) => entry.planId === "spark" && entry.location === location
			);
		expect(small("westeurope")?.ovhVps).toEqual({
			datacenter: "GRA",
			reason: null,
		});
		// Singapore had an HTTP error: out of stock.
		expect(small("southeastasia")?.ovhVps).toEqual({
			datacenter: null,
			reason: "out-of-stock",
		});
		// Japan stays on Azure.
		expect(small("japaneast")?.ovhVps).toBeUndefined();
		// Value servers are still sold on Azure Spot only.
		expect(small("westeurope")?.inStock).toBe(false);
	});
});

describe("VALUE_OVH_ENABLED (issue #99)", () => {
	test("off unless switched on", () => {
		expect(parseValueOvhEnabled({})).toBe(false);
		expect(parseValueOvhEnabled({ VALUE_OVH_ENABLED: "" })).toBe(false);
		expect(parseValueOvhEnabled({ VALUE_OVH_ENABLED: "0" })).toBe(false);
		expect(parseValueOvhEnabled({ VALUE_OVH_ENABLED: "false" })).toBe(false);
		expect(parseValueOvhEnabled({ VALUE_OVH_ENABLED: "1" })).toBe(true);
		expect(parseValueOvhEnabled({ VALUE_OVH_ENABLED: "TRUE" })).toBe(true);
		expect(() => parseValueOvhEnabled({ VALUE_OVH_ENABLED: "maybe" })).toThrow(
			"VALUE_OVH_ENABLED"
		);
	});

	test("declared optional in the env schema, with no default", () => {
		const schema = readFileSync(
			join(import.meta.dir, "../.env.schema"),
			"utf8"
		).replaceAll("\r\n", "\n");
		expect(schema).toContain(`# @public @optional\n${VALUE_OVH_ENV}=\n`);
	});
});

describe("OVH orders only after a cleared payment (issue #99)", () => {
	const NOW = new Date("2026-12-19T12:00:00Z");
	const LATER = new Date("2027-01-19T12:00:00Z");
	const paid = {
		_id: { toString: () => "65f0000000000000000000be" },
		billing: {
			currentPeriodEnd: LATER,
			mode: "subscription",
			subscriptionId: "sub_1",
		},
		planId: "spark",
		status: "provisioning",
	} as unknown as Parameters<typeof orderOvhVps>[1];
	const mockOrders = () => {
		const orders: OvhVpsOrderRequest[] = [];
		return {
			order: (request: OvhVpsOrderRequest) => {
				orders.push(request);
				return Promise.resolve({ orderId: "order_mock_1" });
			},
			orders,
		};
	};
	const unpaid: Record<string, unknown>[] = [
		{ status: "pending_payment" },
		{ billing: { ...paid.billing, subscriptionId: null } },
		{ billing: { ...paid.billing, currentPeriodEnd: null } },
		{ billing: { ...paid.billing, currentPeriodEnd: NOW } },
		{ billing: { ...paid.billing, mode: "usage" } },
	];

	test("a paid server is ordered with its plan's model and extra disk", async () => {
		const orders = mockOrders();
		expect(paymentCleared(paid, NOW)).toBe(true);
		expect(
			await orderOvhVps({ enabled: true, orders }, paid, "GRA", NOW)
		).toEqual({ orderId: "order_mock_1" });
		expect(orders.orders).toEqual([
			{
				datacenter: "GRA",
				extraDisk: "option-additional-disk-2027-100g",
				planCode: "vps-2027-model1",
				serverId: "65f0000000000000000000be",
			},
		]);
	});

	test("refused, and nothing ordered, before the payment clears", async () => {
		for (const change of unpaid) {
			const server = { ...paid, ...change } as typeof paid;
			const orders = mockOrders();
			expect(paymentCleared(server, NOW)).toBe(false);
			const error = await orderOvhVps(
				{ enabled: true, orders },
				server,
				"GRA",
				NOW
			).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(OvhOrderRefused);
			expect((error as OvhOrderRefused).reason).toBe("not_paid");
			expect(orders.orders).toEqual([]);
		}
	});

	test("refused while OVH is off, even when paid", async () => {
		const orders = mockOrders();
		const error = await orderOvhVps(
			{ enabled: false, orders },
			paid,
			"GRA",
			NOW
		).catch((caught: unknown) => caught);
		expect((error as OvhOrderRefused).reason).toBe("off");
		expect(orders.orders).toEqual([]);
	});

	test("refused for a plan without a model or an unknown datacenter", async () => {
		const orders = mockOrders();
		for (const [server, datacenter, reason] of [
			[{ ...paid, planId: "blaze" }, "GRA", "no_plan"],
			[paid, "BHS", "unknown_datacenter"],
		] as const) {
			const error = await orderOvhVps(
				{ enabled: true, orders },
				server as typeof paid,
				datacenter,
				NOW
			).catch((caught: unknown) => caught);
			expect((error as OvhOrderRefused).reason).toBe(reason);
		}
		expect(orders.orders).toEqual([]);
	});
});
