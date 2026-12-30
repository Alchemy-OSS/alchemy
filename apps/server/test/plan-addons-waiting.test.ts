import { describe, expect, it } from "bun:test";

import type { PlanAddonsService } from "../src/services/plan-addons";
import {
	CALLER,
	FakeStore,
	fakePayments,
	fakeServer,
	GB,
	PERIOD_END,
	setup,
} from "./helpers/plan-addons-fakes";

/**
 * Changes in the middle of a period wait for the next invoice. Removing the
 * add-on counts them: half of the period is still to run in these tests.
 */
const HALF = Math.round(GB * 0.5);
const paidOne = {
	extraMemoryGb: 1,
	memoryPeriodEnd: PERIOD_END,
	memorySubscriptionId: "sub_m",
};
const asleep = fakeServer({ status: "hibernated" });

async function changeTo(
	service: PlanAddonsService,
	extraMemoryGb: number
): Promise<number> {
	const { dueNowCents } = await service.quote(asleep, {
		extraMemoryGb,
		extraServers: 0,
	});
	await service.apply(
		asleep,
		{ acceptedDueNowCents: dueNowCents, extraMemoryGb, extraServers: 0 },
		CALLER
	);
	return dueNowCents;
}

describe("removing an add-on with changes that wait for an invoice", () => {
	it("a raise and its removal at once refund only what was paid", async () => {
		const store = new FakeStore(paidOne);
		const { paid, service } = setup({ store });
		await changeTo(service, 4);
		expect(store.record.memoryWaitingCents).toBe(Math.round(GB * 1.5));
		const due = await changeTo(service, 0);
		expect(Math.abs(due + HALF)).toBeLessThanOrEqual(1);
		expect(paid.calls).toEqual([
			["setSeats", "sub_m", 4],
			["end", "sub_m", -due],
		]);
		expect(store.record).toMatchObject({
			extraMemoryGb: 0,
			memorySubscriptionId: null,
			memoryWaitingCents: 0,
			memoryWaitingUntil: null,
		});
	});

	it("a credit that waits is refunded too", async () => {
		const store = new FakeStore({ ...paidOne, extraMemoryGb: 4 });
		const { service } = setup({ store });
		await changeTo(service, 1);
		const due = await changeTo(service, 0);
		expect(Math.abs(due + 4 * HALF)).toBeLessThanOrEqual(3);
	});

	it("what is left to pay is billed: it ends with its period", async () => {
		// Raised early in the period: more is waiting than is unused now.
		const store = new FakeStore({
			...paidOne,
			extraMemoryGb: 4,
			memoryWaitingCents: 3 * GB,
			memoryWaitingUntil: PERIOD_END,
		});
		const { paid, service } = setup({ store });
		const quote = await service.quote(asleep, {
			extraMemoryGb: 0,
			extraServers: 0,
		});
		expect(quote.lines[0]).toMatchObject({
			afterQuantity: 0,
			kind: "next_invoice",
		});
		const due = await changeTo(service, 0);
		expect(due).toBe(3 * GB - 2 * GB);
		const [seats, close, refund] = paid.calls;
		expect(seats).toEqual(["setSeats", "sub_m", 1]);
		expect(close).toEqual(["close", "sub_m"]);
		// The last unit was paid: its unused half goes back.
		expect(refund?.[0]).toBe("refund");
		expect(Math.abs((refund?.[2] as number) - HALF)).toBeLessThanOrEqual(1);
		expect(store.record).toMatchObject({
			closingSubscriptionIds: ["sub_m"],
			extraMemoryGb: 0,
			memorySubscriptionId: null,
		});
	});

	it("a removal that stops halfway keeps one unit and what it owes", async () => {
		const store = new FakeStore({
			...paidOne,
			extraMemoryGb: 4,
			memoryWaitingCents: 3 * GB,
			memoryWaitingUntil: PERIOD_END,
		});
		const { payments } = fakePayments();
		payments.close = () => Promise.reject(new Error("polar down"));
		const { service } = setup({ payments, store });
		const error = await changeTo(service, 0).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(Error);
		expect(store.record).toMatchObject({
			extraMemoryGb: 1,
			memorySubscriptionId: "sub_m",
			memoryWaitingCents: 3 * GB + Math.round(-GB * 1.5),
		});
	});

	it("changes of an earlier period are invoiced and no longer count", async () => {
		const store = new FakeStore({
			...paidOne,
			memoryWaitingCents: 3 * GB,
			memoryWaitingUntil: new Date("2026-11-26T12:00:00.000Z"),
		});
		const { service } = setup({ store });
		expect(await changeTo(service, 0)).toBe(Math.round(-GB * 0.5));
	});

	it("a refund that fails still removes the add-on", async () => {
		const store = new FakeStore(paidOne);
		const { payments } = fakePayments([], false);
		const { service } = setup({ payments, store });
		await changeTo(service, 0);
		expect(store.record.extraMemoryGb).toBe(0);
	});
});
