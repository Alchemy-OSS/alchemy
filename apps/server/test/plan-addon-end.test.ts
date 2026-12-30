import { beforeEach, describe, expect, it } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";

import { addonSuccessUrl } from "../src/billing/checkout-url";
import { PolarPlanAddonPayments } from "../src/billing/plan-addon-polar";
import type { ApiHttpError } from "../src/lib/errors";

const calls: string[] = [];
let status = "active";
let refundedAmount = 0;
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
		get: () => Promise.resolve({ cancelAtPeriodEnd: false, status }),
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
	failing = null;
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
