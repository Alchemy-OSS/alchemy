import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { refundEndsPlan } from "../src/billing/refunds";
import {
	awaitsPlanPayment,
	billingAllowsRun,
	extraServerIsPaid,
	runsWithoutPaying,
	startRefusal,
} from "../src/billing/unpaid-plan";

const NOW = new Date("2026-12-16T12:00:00.000Z");
const LATER = new Date("2027-01-01T00:00:00.000Z");
const EARLIER = new Date("2026-12-01T00:00:00.000Z");

const server = (fields: Record<string, unknown> = {}) =>
	({
		billing: { mode: "free" },
		status: "active",
		...fields,
	}) as unknown as GameServerDoc;

const paid = (fields: Record<string, unknown> = {}) =>
	server({
		billing: {
			currentPeriodEnd: LATER,
			mode: "subscription",
			subscriptionId: "sub_1",
		},
		...fields,
	});

describe("runsWithoutPaying", () => {
	test("a free record is unpaid only on a platform that bills", () => {
		expect(runsWithoutPaying(server(), "subscription")).toBe(true);
		expect(runsWithoutPaying(server(), "usage")).toBe(true);
		expect(runsWithoutPaying(server({ billing: {} }), "usage")).toBe(true);
		expect(runsWithoutPaying(server(), "disabled")).toBe(false);
	});

	test("an hourly server is unpaid on a monthly platform", () => {
		const hourly = server({ billing: { mode: "usage" } });
		expect(runsWithoutPaying(hourly, "subscription")).toBe(true);
		expect(runsWithoutPaying(hourly, "usage")).toBe(false);
	});

	test("complimentary, trial and extra servers are free by design", () => {
		for (const fields of [
			{ complimentary: { provider: "azure" } },
			{ trial: { active: true } },
			{ extraServerOf: "main" },
		]) {
			expect(runsWithoutPaying(server(fields), "subscription")).toBe(false);
		}
	});
});

describe("billingAllowsRun", () => {
	test("needs a paid period that has not ended", () => {
		expect(billingAllowsRun("subscription", paid(), NOW)).toBe(true);
		expect(
			billingAllowsRun(
				"subscription",
				paid({
					billing: {
						currentPeriodEnd: EARLIER,
						mode: "subscription",
						subscriptionId: "sub_1",
					},
				}),
				NOW
			)
		).toBe(false);
		expect(billingAllowsRun("subscription", server(), NOW)).toBe(false);
	});

	test("never while suspended or waiting for the first payment", () => {
		expect(
			billingAllowsRun("subscription", paid({ suspendedAt: NOW }), NOW)
		).toBe(false);
		expect(
			billingAllowsRun("usage", paid({ status: "pending_payment" }), NOW)
		).toBe(false);
	});
});

describe("startRefusal", () => {
	test("only a suspended server's final backup may start it", () => {
		expect(
			startRefusal(paid({ suspendedAt: NOW }), "subscription")
		).not.toBeNull();
		expect(
			startRefusal(
				paid({
					billing: {
						mode: "subscription",
						unpaidFinalBackup: { backupId: null, startedAt: NOW },
					},
					suspendedAt: NOW,
				}),
				"subscription"
			)
		).toBeNull();
	});

	test("nothing is refused while billing is off", () => {
		expect(startRefusal(server(), "disabled")).toBeNull();
		expect(startRefusal(null, "subscription")).toBeNull();
	});
});

describe("extraServerIsPaid", () => {
	const addon = (fields: Record<string, unknown> = {}) =>
		paid({
			planAddons: { extraServers: 1, serversSubscriptionId: "sub_x" },
			...fields,
		});

	test("follows the main server's plan and its extra-server payment", () => {
		expect(extraServerIsPaid(server(), addon(), "subscription")).toBe(true);
		expect(extraServerIsPaid(server(), paid(), "subscription")).toBe(false);
		expect(extraServerIsPaid(server(), server(), "subscription")).toBe(false);
		expect(extraServerIsPaid(server(), null, "subscription")).toBe(false);
	});

	test("a failed renewal pays for none until it goes through", () => {
		const lapsed = addon({
			planAddons: { extraServers: 0, serversSubscriptionId: "sub_x" },
		});
		expect(extraServerIsPaid(server(), lapsed, "subscription")).toBe(false);
		expect(
			extraServerIsPaid(server({ suspendedAt: NOW }), lapsed, "subscription")
		).toBe(true);
	});
});

describe("awaitsPlanPayment", () => {
	test("a pending or suspended server, never an extra or complimentary", () => {
		expect(
			awaitsPlanPayment(server({ status: "pending_payment" }), "subscription")
		).toBe(true);
		const suspended = { status: "suspended", suspendedAt: NOW };
		expect(awaitsPlanPayment(paid(suspended), "subscription")).toBe(true);
		expect(
			awaitsPlanPayment(
				paid({ ...suspended, extraServerOf: "main" }),
				"subscription"
			)
		).toBe(false);
		expect(awaitsPlanPayment(paid(), "subscription")).toBe(false);
	});
});

describe("refundEndsPlan", () => {
	const order = (fields: Record<string, unknown> = {}) =>
		({
			createdAt: NOW,
			status: "refunded",
			subscription: { currentPeriodStart: NOW },
			...fields,
		}) as unknown as Parameters<typeof refundEndsPlan>[0];

	test("the whole payment of the running period, nothing less", () => {
		expect(refundEndsPlan(order())).toBe(true);
		expect(refundEndsPlan(order({ status: "partially_refunded" }))).toBe(false);
		expect(refundEndsPlan(order({ createdAt: EARLIER }))).toBe(false);
	});
});
