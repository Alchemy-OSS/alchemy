import { describe, expect, it } from "bun:test";

import { PolarPlanStoragePayments } from "../src/billing/plan-storage-polar";

function setup(
	options: {
		refundFails?: boolean;
		status?: string;
		updateFails?: boolean;
	} = {}
) {
	const calls: [string, unknown][] = [];
	const call =
		(name: string, result: unknown, rejects = false) =>
		(args: unknown) => {
			calls.push([name, args]);
			return rejects
				? Promise.reject(new Error(`${name} failed`))
				: Promise.resolve(result);
		};
	const polar = {
		orders: { get: call("order", { netAmount: 500, refundedAmount: 200 }) },
		refunds: { create: call("refund", {}, options.refundFails) },
		subscriptions: {
			get: call("get", { status: options.status ?? "active" }),
			revoke: call("revoke", {}, options.status !== undefined),
			update: call("update", {}, options.updateFails),
		},
	};
	const payments = new PolarPlanStoragePayments({
		invoices: {} as never,
		polar: polar as never,
		products: {},
		successUrl: "https://panel.test/paid",
	});
	return { calls, payments };
}

async function fails(call: Promise<unknown>): Promise<boolean> {
	try {
		await call;
		return false;
	} catch {
		return true;
	}
}

describe("extra storage payments", () => {
	it("charges more GB at once, so nothing is added unpaid", async () => {
		const { calls, payments } = setup();
		await payments.raise("sub_1", 30);
		expect(calls).toEqual([
			[
				"update",
				{
					id: "sub_1",
					subscriptionUpdate: { prorationBehavior: "invoice", seats: 30 },
				},
			],
		]);
		const declined = setup({ updateFails: true }).payments;
		expect(await fails(declined.raise("sub_1", 30))).toBe(true);
	});

	it("opens no checkout without a configured product", async () => {
		const { calls, payments } = setup();
		const checkout = payments.checkout({
			gb: 10,
			server: { _id: "507f1f77bcf86cd799439011" } as never,
			user: { email: "o@example.com", id: "u1" },
		});
		expect(await fails(checkout)).toBe(true);
		expect(calls).toEqual([]);
	});

	it("refunds what is left of the order, then ends the subscription", async () => {
		const { calls, payments } = setup();
		await payments.giveBack("ord_1", "sub_1");
		expect(calls.map(([name]) => name)).toEqual(["order", "refund", "revoke"]);
		expect(calls[1]?.[1]).toMatchObject({ amount: 300, orderId: "ord_1" });
	});

	it("ends the subscription even when the refund fails", async () => {
		const { calls, payments } = setup({ refundFails: true });
		await payments.giveBack("ord_1", "sub_1");
		expect(calls.at(-1)?.[0]).toBe("revoke");
	});

	it("accepts a subscription that ended already", async () => {
		const ended = setup({ status: "canceled" }).payments;
		expect(await fails(ended.end("sub_1"))).toBe(false);
		const running = setup({ status: "active" }).payments;
		expect(await fails(running.end("sub_1"))).toBe(true);
	});
});
