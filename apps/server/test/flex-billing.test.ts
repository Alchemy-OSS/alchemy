import { describe, expect, test } from "bun:test";
import {
	FLEX_SIZES,
	flexBreakEvenHours,
	flexCapMc,
	flexHourChargeMc,
	flexHourMc,
	flexSizesFor,
	flexSuggestsMonthly,
} from "@alchemy/shared/flex";

import { flexChargeId, newFlexLedger, planNextHour } from "../src/flex/ledger";
import { createFlexWorld } from "./helpers/flex-fakes";

/**
 * Flex plans (issue #117): every hour is paid from prepaid credit before
 * it runs, once per hour whatever re-runs, capped per calendar month; the
 * meter warns at low credit and puts the server to sleep when the wallet
 * refuses the next hour. Real credits wallet on fake Polar, hand clock,
 * ledgers in memory.
 */

const OWNER = "user-1";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = "2026-12-01T10:00:00.000Z";
const SMALL = FLEX_SIZES["flex-4-eu"];
/** 2.5 credits (cents) an hour. */
const HOUR_MC = 2500;

async function charges(world: ReturnType<typeof createFlexWorld>) {
	return (await world.credits.wallet.recentCharges(OWNER, 50)).charges;
}

describe("flex prices", () => {
	test("the decided table: hourly price and monthly cap per size", () => {
		expect(flexHourMc(SMALL)).toBe(HOUR_MC);
		expect(flexCapMc(SMALL)).toBe(1_199_000);
		expect(flexHourMc(FLEX_SIZES["flex-8-eu"])).toBe(4000);
		expect(flexHourMc(FLEX_SIZES["flex-16-eu"])).toBe(7000);
		expect(flexHourMc(FLEX_SIZES["flex-8-ovh"])).toBe(8000);
		expect(flexCapMc(FLEX_SIZES["flex-8-ovh"])).toBe(4_499_000);
	});

	test("an hour costs the price, the rest up to the cap, then nothing", () => {
		const cap = flexCapMc(SMALL);
		expect(flexHourChargeMc(SMALL, 0)).toBe(HOUR_MC);
		expect(flexHourChargeMc(SMALL, cap - 1000)).toBe(1000);
		expect(flexHourChargeMc(SMALL, cap)).toBe(0);
		expect(flexHourChargeMc(SMALL, cap + 5000)).toBe(0);
	});

	test("sizes by region, and the always-on suggestion outside the EU", () => {
		expect(flexSizesFor("nbg1").map((size) => size.id)).toEqual([
			"flex-4-eu",
			"flex-8-eu",
			"flex-16-eu",
		]);
		expect(flexSizesFor("ash").map((size) => size.id)).toEqual(["flex-8-ovh"]);
		expect(flexBreakEvenHours(FLEX_SIZES["flex-8-ovh"])).toBe(250);
		expect(flexBreakEvenHours(FLEX_SIZES["flex-8-eu"])).toBeNull();
		expect(flexSuggestsMonthly(FLEX_SIZES["flex-8-ovh"], 249)).toBe(false);
		expect(flexSuggestsMonthly(FLEX_SIZES["flex-8-ovh"], 250)).toBe(true);
	});
});

describe("flex hours: paid before they run", () => {
	test("the first hour is charged once, with its own charge id", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1", status: "hibernated" });
		const outcome = await world.billing.payNextHour("s1");
		expect(outcome.kind).toBe("paid");
		const ledger = world.store.ledger("s1");
		expect(ledger.hours).toBe(1);
		expect(ledger.chargedMc).toBe(HOUR_MC);
		expect(ledger.pending).toBeNull();
		expect(ledger.paidUntil?.getTime()).toBe(Date.parse(START) + HOUR);
		const [charge, ...more] = await charges(world);
		expect(more).toEqual([]);
		expect(charge?.id).toBe(flexChargeId("s1", new Date(START)));
		expect(charge?.kind).toBe("flex");
	});

	test("nothing more is charged inside a paid hour, however often it runs", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1" });
		await world.billing.payNextHour("s1");
		for (const minutes of [1, 30, 57]) {
			world.clock.set(new Date(Date.parse(START) + minutes * MINUTE));
			expect((await world.billing.payNextHour("s1")).kind).toBe("not_due");
		}
		expect(await charges(world)).toHaveLength(1);
	});

	test("the next hour is charged 2 minutes ahead and follows on", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1" });
		await world.billing.payNextHour("s1");
		world.clock.set(new Date(Date.parse(START) + HOUR - 2 * MINUTE));
		expect((await world.billing.payNextHour("s1")).kind).toBe("paid");
		const ledger = world.store.ledger("s1");
		expect(ledger.hours).toBe(2);
		expect(ledger.paidUntil?.getTime()).toBe(Date.parse(START) + 2 * HOUR);
		expect((await charges(world)).map((charge) => charge.id)).toEqual([
			flexChargeId("s1", new Date(Date.parse(START) + HOUR)),
			flexChargeId("s1", new Date(START)),
		]);
	});

	test("a wake later in a paid hour costs nothing; after it, a new hour starts now", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1", status: "hibernated" });
		await world.billing.payNextHour("s1");
		world.clock.set(new Date(Date.parse(START) + 20 * MINUTE));
		expect((await world.billing.payNextHour("s1")).kind).toBe("not_due");
		const later = new Date(Date.parse(START) + 5 * HOUR);
		world.clock.set(later);
		expect((await world.billing.payNextHour("s1")).kind).toBe("paid");
		expect(world.store.ledger("s1").paidUntil?.getTime()).toBe(
			later.getTime() + HOUR
		);
		expect(world.store.ledger("s1").hours).toBe(2);
	});

	test("without credit the hour is refused and the ledger is as before", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 2);
		world.store.add({ id: "s1", status: "hibernated" });
		const before = world.store.ledger("s1");
		expect(
			await world.billing.refusalFor({ flex: before, userId: OWNER })
		).toEqual({
			code: "credits_empty",
			message: expect.any(String),
		});
		const outcome = await world.billing.payNextHour("s1");
		expect(outcome).toMatchObject({ code: "credits_empty", kind: "refused" });
		expect(world.store.ledger("s1")).toEqual(before);
		expect(await charges(world)).toEqual([]);
		const view = await world.credits.wallet.view(OWNER);
		expect(view.spendableCredits).toBe(2);
	});

	test("a ledger changed by another writer is left alone (busy)", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1" });
		world.store.loseNextSwaps = 1;
		expect((await world.billing.payNextHour("s1")).kind).toBe("busy");
		expect(await charges(world)).toEqual([]);
		expect(world.store.ledger("s1").hours).toBe(0);
	});

	test("a first hour the meter pays in the same moment counts as paid (#302)", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1" });
		const outcomes = await Promise.all([
			world.billing.payFirstHour("s1"),
			world.billing.payNextHour("s1"),
		]);
		expect(["not_due", "paid"]).toContain(outcomes[0].kind);
		expect(await charges(world)).toHaveLength(1);
		expect(world.store.ledger("s1").hours).toBe(1);

		// Lost to another writer once: looked at again, then paid.
		world.store.add({ id: "s2" });
		world.store.loseNextSwaps = 1;
		expect((await world.billing.payFirstHour("s2")).kind).toBe("paid");
	});
});

describe("flex hours: restarts never charge twice", () => {
	test("an hour written but not charged (crash) is charged once on the next run", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		const record = world.store.add({ id: "s1" });
		const { next } = planNextHour(record.flex, SMALL, "s1", world.clock.now());
		await world.store.swap("s1", record.flex, next);
		// Settled, and the hour it paid is not over: nothing new is due.
		expect((await world.billing.payNextHour("s1")).kind).toBe("not_due");
		expect((await world.billing.payNextHour("s1")).kind).toBe("not_due");
		expect(await charges(world)).toHaveLength(1);
		expect(world.store.ledger("s1")).toMatchObject({ hours: 1, pending: null });
	});

	test("an hour charged but not marked settled (crash) is not charged again", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		const record = world.store.add({ id: "s1" });
		const { charge, next } = planNextHour(
			record.flex,
			SMALL,
			"s1",
			world.clock.now()
		);
		await world.store.swap("s1", record.flex, next);
		await world.credits.wallet.debit(OWNER, {
			amount: charge.amountMc,
			at: charge.start,
			id: charge.id,
			kind: "flex",
			label: "Flex 4 GB, 1 hour",
			serverId: "s1",
		});
		expect((await world.billing.payNextHour("s1")).kind).toBe("not_due");
		expect(await charges(world)).toHaveLength(1);
		expect(world.store.ledger("s1")).toMatchObject({
			chargedMc: HOUR_MC,
			hours: 1,
			pending: null,
		});
		expect((await world.credits.wallet.view(OWNER)).spendableCredits).toBe(
			97.5
		);
	});

	test("an unsettled hour does not count as paid for a start", async () => {
		const { flexUnpaid } = await import("../src/flex/ledger");
		const world = createFlexWorld();
		const record = world.store.add({ id: "s1" });
		const { next } = planNextHour(record.flex, SMALL, "s1", world.clock.now());
		expect(flexUnpaid({ billing: { flex: next } }, world.clock.now())).toBe(
			true
		);
	});
});

describe("flex hours: cap, month and billing off", () => {
	test("past the monthly cap hours are free and still counted", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		const cap = flexCapMc(SMALL);
		world.store.add({
			flex: {
				...newFlexLedger(SMALL.id, new Date(START)),
				chargedMc: cap - 1000,
				hours: 470,
			},
			id: "s1",
		});
		expect((await world.billing.payNextHour("s1")).kind).toBe("paid");
		expect(world.store.ledger("s1")).toMatchObject({
			chargedMc: cap,
			hours: 471,
		});
		world.clock.set(new Date(Date.parse(START) + HOUR));
		expect(await world.billing.payNextHour("s1")).toMatchObject({
			amountMc: 0,
			kind: "paid",
		});
		expect(world.store.ledger("s1")).toMatchObject({
			chargedMc: cap,
			hours: 472,
		});
		expect((await charges(world)).map((charge) => charge.credits)).toEqual([1]);
	});

	test("a capped hour runs without credit", async () => {
		const world = createFlexWorld();
		const capped = {
			...newFlexLedger(SMALL.id, new Date(START)),
			chargedMc: flexCapMc(SMALL),
		};
		world.store.add({ flex: capped, id: "s1" });
		expect(
			await world.billing.refusalFor({ flex: capped, userId: OWNER })
		).toBeNull();
		expect((await world.billing.payNextHour("s1")).kind).toBe("paid");
	});

	test("a new UTC month starts the cap again", async () => {
		const world = createFlexWorld({ start: "2027-01-01T00:30:00.000Z" });
		world.polar?.grant(OWNER, 100);
		world.store.add({
			flex: {
				...newFlexLedger(SMALL.id, new Date("2026-12-31T22:00:00.000Z")),
				chargedMc: flexCapMc(SMALL),
				hours: 600,
			},
			id: "s1",
		});
		expect(await world.billing.payNextHour("s1")).toMatchObject({
			amountMc: HOUR_MC,
			kind: "paid",
		});
		expect(world.store.ledger("s1")).toMatchObject({
			chargedMc: HOUR_MC,
			hours: 1,
			month: "2027-01",
		});
	});

	test("with billing off hours are counted and nothing is charged", async () => {
		const world = createFlexWorld({ billingEnabled: false });
		world.store.add({ id: "s1" });
		expect(await world.billing.payNextHour("s1")).toMatchObject({
			amountMc: 0,
			kind: "paid",
		});
		expect(world.store.ledger("s1")).toMatchObject({ chargedMc: 0, hours: 1 });
		expect(await world.billing.spendableMc(OWNER)).toBeNull();
		expect(
			await world.billing.creditLow({
				flex: world.store.ledger("s1"),
				userId: OWNER,
			})
		).toBe(false);
	});
});

describe("flex meter: low and no credit", () => {
	const dueAt = (hours: number) =>
		new Date(Date.parse(START) + hours * HOUR - MINUTE);

	test("low credit warns the owner once, again only after a top-up", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 10);
		world.store.add({ id: "s1" });
		await world.meter.tick();
		expect(world.sent).toEqual([]);
		world.clock.set(dueAt(1));
		await world.meter.tick();
		world.clock.set(dueAt(2));
		await world.meter.tick();
		expect(world.sent).toEqual([{ hoursLeft: 1, kind: "low", serverId: "s1" }]);
		expect(world.store.ledger("s1").lowCreditWarnedAt).not.toBeNull();
		world.polar?.grant(OWNER, 100);
		world.clock.set(dueAt(3));
		await world.meter.tick();
		expect(world.store.ledger("s1").lowCreditWarnedAt).toBeNull();
		expect(world.slept).toEqual([]);
	});

	test("when the wallet refuses the next hour the server is told and sleeps", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 3);
		world.store.add({ id: "s1" });
		await world.meter.tick();
		expect(world.store.ledger("s1").hours).toBe(1);
		world.clock.set(dueAt(1));
		await world.meter.tick();
		expect(world.sent.map((sent) => sent.kind)).toEqual(["low", "out"]);
		expect(world.slept).toEqual(["s1"]);
		expect(world.store.ledger("s1")).toMatchObject({ hours: 1, pending: null });
		expect((await world.credits.wallet.view(OWNER)).spendableCredits).toBe(0.5);
	});

	test("a sleeping server is not metered", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({
			desiredState: "hibernated",
			id: "s1",
			status: "hibernated",
		});
		await world.meter.tick();
		expect(world.store.ledger("s1").hours).toBe(0);
		expect(await charges(world)).toEqual([]);
	});

	test("an unreadable balance keeps the paid hour, then the server sleeps", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		world.store.add({ id: "s1" });
		await world.meter.tick();
		if (world.polar) {
			world.polar.failWith = new Error("Polar is down");
		}
		world.clock.set(dueAt(1));
		await world.meter.tick();
		expect(world.slept).toEqual([]);
		world.clock.set(new Date(Date.parse(START) + HOUR + MINUTE));
		await world.meter.tick();
		expect(world.slept).toEqual(["s1"]);
		expect(world.store.ledger("s1").hours).toBe(1);
	});

	test("a charge left pending on a sleeping server is settled once", async () => {
		const world = createFlexWorld();
		world.polar?.grant(OWNER, 100);
		const record = world.store.add({
			desiredState: "hibernated",
			id: "s1",
			status: "hibernated",
		});
		const { next } = planNextHour(record.flex, SMALL, "s1", world.clock.now());
		await world.store.swap("s1", record.flex, next);
		await world.meter.tick();
		await world.meter.tick();
		expect(world.store.ledger("s1")).toMatchObject({ hours: 1, pending: null });
		expect(await charges(world)).toHaveLength(1);
	});
});
