import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import {
	billingAllowsRun,
	PLAN_STORAGE_START_REASON,
	startRefusal,
} from "../src/billing/unpaid-plan";
import {
	hasAddonSubscriptions,
	transferBillingDecision,
} from "../src/services/ownership-transfer";
import { queueWake } from "../src/services/power";

/**
 * #82: a disk never shrinks, so a server whose disk has more extra storage
 * than is paid does not start, whatever asks for it, until it is paid
 * again. Its files are kept. It cannot change owner while someone pays for
 * its storage.
 */

const NOW = new Date("2026-12-16T12:00:00.000Z");
const LATER = new Date("2027-01-01T00:00:00.000Z");

const server = (
	planStorage: Record<string, unknown> | null,
	fields: Record<string, unknown> = {}
) =>
	({
		_id: { toString: () => "507f1f77bcf86cd799439011" },
		billing: {
			currentPeriodEnd: LATER,
			mode: "subscription",
			subscriptionId: "sub_plan",
		},
		planStorage,
		status: "hibernated",
		...fields,
	}) as unknown as GameServerDoc;

const PAID = { diskGb: 20, gb: 20, lapsedAt: null };
const FAILED = { diskGb: 20, gb: 20, lapsedAt: NOW };
const ENDED = { diskGb: 20, gb: 0, lapsedAt: NOW };

const allowed = (doc: GameServerDoc) =>
	billingAllowsRun("subscription", doc, NOW);

describe("starting a server with extra storage", () => {
	test("paid storage, or none, changes nothing", () => {
		for (const stored of [null, PAID, { diskGb: 0, gb: 0, lapsedAt: NOW }]) {
			expect(allowed(server(stored))).toBe(true);
			expect(startRefusal(server(stored), "subscription")).toBeNull();
		}
	});

	test("unpaid storage on the disk stops every start", () => {
		for (const stored of [FAILED, ENDED]) {
			expect(allowed(server(stored))).toBe(false);
			expect(startRefusal(server(stored), "subscription")).toBe(
				PLAN_STORAGE_START_REASON
			);
		}
	});

	test("the final backup of an unpaid server still runs", () => {
		const doc = server(ENDED, {
			billing: {
				mode: "subscription",
				unpaidFinalBackup: { backupId: null, startedAt: NOW },
			},
			suspendedAt: NOW,
		});
		expect(startRefusal(doc, "subscription")).toBeNull();
	});

	test("a wake says what has to be paid and queues nothing", async () => {
		const queued: string[] = [];
		const deps = {
			billing: { canRun: () => true },
			queue: {
				enqueue: (_id: string, action: string) => {
					queued.push(action);
					return Promise.resolve();
				},
				startsPaused: false,
			},
			store: {},
		} as unknown as Parameters<typeof queueWake>[0];
		await expect(queueWake(deps, server(ENDED), "u1")).rejects.toThrow(
			"extra storage of this server is not paid"
		);
		expect(queued).toEqual([]);
	});
});

describe("handing over a server with extra storage", () => {
	test("is refused while it has a subscription or an open checkout", () => {
		for (const planStorage of [
			{ subscriptionId: "sub_storage" },
			{ checkoutId: "co_1" },
		]) {
			const doc = { ...server(null), planStorage, status: "active" };
			expect(hasAddonSubscriptions(doc)).toBe(true);
			const decision = transferBillingDecision("subscription", doc);
			expect(decision.allowed ? null : decision.reason).toBe("addons");
		}
	});

	test("the change of owner checks again that none is on", () => {
		const doc = { ...server(null), status: "active" };
		const decision = transferBillingDecision("subscription", doc);
		expect(decision.allowed && decision.filter).toMatchObject({
			"planStorage.checkoutId": null,
			"planStorage.subscriptionId": null,
		});
	});
});
