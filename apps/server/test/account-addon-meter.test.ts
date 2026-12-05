import { describe, expect, test } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ADDON_PRICES, addonHourlyCents } from "@alchemy/shared/addon-prices";

import {
	AccountAddonMeter,
	accountAddonEvent,
	accountAddonStep,
} from "../src/billing/account-addon-meter";
import {
	type AccountAddonRow,
	accountAddonRangeCents,
	openedRow,
} from "../src/billing/account-addon-store";
import {
	MAX_REJECTED_ATTEMPTS,
	usageBackoffMs,
} from "../src/billing/polar-report";
import { USAGE_EVENT_NAME } from "../src/billing/usage-zones";
import { MemoryAccountAddonStore } from "./helpers/memory-account-addon-store";

/**
 * Account add-ons paid with the plan (priority support) on the account's
 * usage invoice: the per-minute rule, the Polar events and the report
 * loop, with an in-memory store, a fake Polar and fixed clocks.
 */

const START = new Date("2027-03-01T00:00:00Z");
const MINUTE = 60_000;

function row(fields: Partial<AccountAddonRow> = {}): AccountAddonRow {
	return {
		...openedRow("acct_1", "priority-support", 1, START),
		id: "row_1",
		...fields,
	};
}

interface IngestedEvent {
	externalCustomerId: string;
	externalId: string;
	metadata: Record<string, unknown>;
	name: string;
}

/** `polar.events.ingest` that records events, or fails with `failWith`. */
function fakePolar() {
	const events: IngestedEvent[] = [];
	const state: { failWith: unknown } = { failWith: null };
	const polar = {
		events: {
			ingest: (input: { events: IngestedEvent[] }) => {
				if (state.failWith) {
					return Promise.reject(state.failWith);
				}
				events.push(...input.events);
				return Promise.resolve({});
			},
		},
	} as unknown as PolarClient;
	return { events, polar, state };
}

describe("account add-on minutes", () => {
	test("bills whole minutes since the last advance, times the units", () => {
		const now = new Date(START.getTime() + 5 * MINUTE + 30_000);
		expect(accountAddonStep(row({ units: 2 }), now)).toEqual({
			action: "claim",
			pending: {
				from: START,
				id: `account:row_1:${START.getTime() + 5 * MINUTE}`,
				minutes: 10,
				to: new Date(START.getTime() + 5 * MINUTE),
			},
		});
		expect(accountAddonStep(row(), new Date(START.getTime() + 59_000))).toEqual(
			{ action: "none" }
		);
	});

	test("an ended row is billed up to its end, then closed", () => {
		const ended = row({
			endedAt: new Date(START.getTime() + 3 * MINUTE),
			status: "ended",
		});
		const later = new Date(START.getTime() + 60 * MINUTE);
		const step = accountAddonStep(ended, later);
		expect(step.action === "claim" && step.pending.minutes).toBe(3);
		expect(
			accountAddonStep(
				{ ...ended, meteredThrough: new Date(START.getTime() + 3 * MINUTE) },
				later
			)
		).toEqual({ action: "close" });
	});

	test("an unacknowledged advance is sent again as it is", () => {
		const pending = {
			from: START,
			id: "account:row_1:1",
			minutes: 4,
			to: new Date(START.getTime() + 4 * MINUTE),
		};
		expect(
			accountAddonStep(
				row({ pending }),
				new Date(START.getTime() + 99 * MINUTE)
			)
		).toEqual({ action: "resend", pending });
	});

	test("the event names the account as customer and the add-on's meter state", () => {
		const pending = {
			from: START,
			id: "account:row_1:2",
			minutes: 7,
			to: START,
		};
		expect(accountAddonEvent(row(), pending, START)).toEqual({
			externalCustomerId: "acct_1",
			externalId: "account:row_1:2",
			metadata: {
				minutes: 7,
				planId: "",
				serverId: "",
				state: "priority_support",
			},
			name: USAGE_EVENT_NAME,
			timestamp: START,
		});
		expect(
			accountAddonEvent({ accountId: "a", addonId: "website" }, pending, START)
		).toBeNull();
	});

	test("counts the billed cents inside a month for the usage minimum", () => {
		const hourly = addonHourlyCents(ADDON_PRICES["priority-support"]);
		const billed = row({
			meteredThrough: new Date("2027-04-01T06:00:00Z"),
			startedAt: new Date("2027-03-31T22:00:00Z"),
			units: 2,
		});
		// Two of its eight hours fall in March.
		expect(
			accountAddonRangeCents(
				billed,
				new Date("2027-03-01T00:00:00Z"),
				new Date("2027-04-01T00:00:00Z")
			)
		).toBeCloseTo(2 * 2 * hourly, 10);
		expect(
			accountAddonRangeCents(
				{ ...billed, addonId: "website" },
				new Date("2027-03-01T00:00:00Z"),
				new Date("2027-04-01T00:00:00Z")
			)
		).toBe(0);
	});
});

/** The account keeps a paid usage server (no database lookup). */
const STILL_PAYING = { paidServersGoneAt: () => Promise.resolve(null) };

describe("account add-on meter", () => {
	test("ends the row when the account's last paid server went, billing up to then", async () => {
		const store = new MemoryAccountAddonStore();
		await store.open("acct_1", "priority-support", 1, START);
		const { events, polar } = fakePolar();
		const goneAt = new Date(START.getTime() + 7 * MINUTE);
		const meter = new AccountAddonMeter(polar, store, {
			paidServersGoneAt: () => Promise.resolve(goneAt),
		});
		const later = new Date(START.getTime() + 60 * MINUTE);
		await meter.tick(later);
		await meter.tick(later);
		expect(events.map((event) => event.metadata.minutes)).toEqual([7]);
		expect(store.rows[0]?.status).toBe("closed");
		expect(store.rows[0]?.endedAt).toEqual(goneAt);
	});

	test("reports each advance once, and nothing more until the next minute", async () => {
		const store = new MemoryAccountAddonStore();
		await store.open("acct_1", "priority-support", 1, START);
		const { events, polar } = fakePolar();
		const meter = new AccountAddonMeter(polar, store, STILL_PAYING);
		const now = new Date(START.getTime() + 10 * MINUTE);
		expect(await meter.tick(now)).toBe(1);
		expect(await meter.tick(now)).toBe(0);
		expect(events.map((event) => event.metadata.minutes)).toEqual([10]);
		expect(store.rows[0]?.pending).toBeNull();
	});

	test("a failed report keeps the advance and resends the same event id after the backoff", async () => {
		const store = new MemoryAccountAddonStore();
		await store.open("acct_1", "priority-support", 1, START);
		const { events, polar, state } = fakePolar();
		const meter = new AccountAddonMeter(polar, store, STILL_PAYING);
		const now = new Date(START.getTime() + 10 * MINUTE);
		state.failWith = new Error("polar down");
		expect(await meter.tick(now)).toBe(0);
		const [failedRow] = store.rows;
		expect(failedRow?.attempts).toBe(1);
		expect(failedRow?.nextAttemptAt).toEqual(
			new Date(now.getTime() + usageBackoffMs(0))
		);
		state.failWith = null;
		// Still backing off.
		expect(await meter.tick(new Date(now.getTime() + MINUTE))).toBe(0);
		const retryAt = new Date(now.getTime() + usageBackoffMs(0));
		expect(await meter.tick(retryAt)).toBe(1);
		expect(events[0]?.externalId).toBe(
			`account:row_1:${START.getTime() + 10 * MINUTE}`
		);
		expect(events[0]?.metadata.minutes).toBe(10);
	});

	test("an event Polar keeps rejecting on its own is written off, not retried forever", async () => {
		const store = new MemoryAccountAddonStore();
		await store.open("acct_1", "priority-support", 1, START);
		const [target] = store.rows;
		if (!target) {
			throw new Error("row missing");
		}
		target.attempts = MAX_REJECTED_ATTEMPTS - 1;
		const { polar, state } = fakePolar();
		state.failWith = { message: "invalid", statusCode: 422 };
		const meter = new AccountAddonMeter(polar, store, STILL_PAYING);
		await meter.tick(new Date(START.getTime() + 10 * MINUTE));
		expect(target.pending).toBeNull();
		expect(target.meteredThrough).toEqual(
			new Date(START.getTime() + 10 * MINUTE)
		);
	});

	test("closes an ended row once every minute is reported", async () => {
		const store = new MemoryAccountAddonStore();
		await store.open("acct_1", "priority-support", 1, START);
		await store.end(
			"acct_1",
			"priority-support",
			new Date(START.getTime() + 2 * MINUTE)
		);
		const { events, polar } = fakePolar();
		const meter = new AccountAddonMeter(polar, store, STILL_PAYING);
		const later = new Date(START.getTime() + 30 * MINUTE);
		await meter.tick(later);
		await meter.tick(later);
		expect(events.map((event) => event.metadata.minutes)).toEqual([2]);
		expect(store.rows[0]?.status).toBe("closed");
	});
});
