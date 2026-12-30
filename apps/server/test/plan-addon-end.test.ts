import { beforeEach, describe, expect, it } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";

import { addonSuccessUrl } from "../src/billing/checkout-url";
import { PolarPlanAddonPayments } from "../src/billing/plan-addon-polar";
import type { ApiHttpError } from "../src/lib/errors";

const calls: string[] = [];
let status = "active";
let refundedAmount = 0;
let cancelAtPeriodEnd = false;
let failing: "refund" | "revoke" | null = null;

const act = (name: string, fails: boolean) => {
	calls.push(name);
	return fails ? Promise.reject(new Error("polar down")) : Promise.resolve({});
};

const polar = {
	orders: {
		list: () =>
			Promise.resolve({
				result: { items: [{ id: "ord_1", netAmount: 500, refundedAmount }] },
			}),
	},
	refunds: {
		create: ({ amount }: { amount: number }) =>
			act(`refund ${amount}`, failing === "refund"),
	},
	subscriptions: {
		get: () => Promise.resolve({ cancelAtPeriodEnd, status }),
		revoke: () => act("revoke", failing === "revoke"),
		update: () => act("update", false),
	},
} as unknown as PolarClient;

const payments = new PolarPlanAddonPayments({
	invoices: {} as never,
	polar,
	products: {},
	successUrl: "https://app.test/success",
});

beforeEach(() => {
	calls.length = 0;
	status = "active";
	refundedAmount = 0;
	cancelAtPeriodEnd = false;
	failing = null;
});

describe("changing the seats of an add-on subscription (#235)", () => {
	it("updates one that renews", async () => {
		await payments.setSeats("sub_1", 2);
		expect(calls).toEqual(["update"]);
	});

	it("refuses one that is set to end: the change would end with it", async () => {
		cancelAtPeriodEnd = true;
		const error = await payments.setSeats("sub_1", 2).catch((e: unknown) => e);
		expect((error as ApiHttpError).code).toBe("plan_addon_ending");
		expect((error as ApiHttpError).status).toBe(409);
		expect(calls).toEqual([]);
	});

	it("still lowers one that is being removed", async () => {
		cancelAtPeriodEnd = true;
		await payments.setSeats("sub_1", 1, { removing: true });
		expect(calls).toEqual(["update"]);
	});
});

describe("ending an add-on subscription", () => {
	it("ends it first, then refunds", async () => {
		expect(await payments.end("sub_1", 300)).toBe(true);
		expect(calls).toEqual(["revoke", "refund 300"]);
	});

	it("refunds nothing when it cannot be ended", async () => {
		failing = "revoke";
		const error = await payments.end("sub_1", 300).catch((e: unknown) => e);
		expect((error as ApiHttpError).code).toBe("billing_failed");
		expect(calls).toEqual(["revoke"]);
	});

	it("a retry after it ended never refunds twice", async () => {
		status = "canceled";
		refundedAmount = 300;
		expect(await payments.end("sub_1", 300)).toBe(true);
		expect(calls).toEqual([]);
	});

	it("a retry sends the refund that is still missing", async () => {
		status = "canceled";
		expect(await payments.end("sub_1", 300)).toBe(true);
		expect(calls).toEqual(["refund 300"]);
	});

	it("refunds no more than is left of the payment", async () => {
		refundedAmount = 400;
		await payments.end("sub_1", 300);
		expect(calls).toEqual(["revoke", "refund 100"]);
	});

	it("says when the refund did not go through", async () => {
		failing = "refund";
		expect(await payments.end("sub_1", 300)).toBe(false);
		expect(calls).toEqual(["revoke", "refund 300"]);
	});
});

it("an add-on's checkout comes back to its own server", () => {
	expect(
		addonSuccessUrl(
			"https://app.test/success?checkout_id={CHECKOUT_ID}",
			"srv1",
			"extra-memory"
		)
	).toBe(
		"https://app.test/success?checkout_id={CHECKOUT_ID}&serverId=srv1&addon=extra-memory"
	);
});
