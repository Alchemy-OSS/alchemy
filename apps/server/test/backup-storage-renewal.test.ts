import { describe, expect, it } from "bun:test";
import { ADDON_CREDITS_GRACE_DAYS } from "@alchemy/shared/addon-prices";
import { backupStoragePrice } from "@alchemy/shared/backup-storage";

import { PAID, PERIOD_START, world } from "./helpers/backup-storage-world";

/**
 * The monthly credits renewal of extra backup space (maintenance chore):
 * charges each month, keeps the GB while credits are short during the grace
 * days, then removes them and tells the owner.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NEXT_MONTH = new Date("2026-12-01T00:00:00Z");
const payer = { accountId: "owner-1", serverId: PAID._id.toString() };

describe("credits renewal of extra backup space", () => {
	it("charges the next month for the whole quantity", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = NEXT_MONTH;
		const steps = await w.service.renewCredits();
		expect(steps.map((step) => step.action)).toEqual(["charge"]);
		expect(w.wallet.debits.map((debit) => debit.cents)).toEqual([
			10 * backupStoragePrice().monthlyCents,
			10 * backupStoragePrice().monthlyCents,
		]);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(10);
	});

	it("removes the GB once the grace days pass without credits", async () => {
		const w = world();
		expect(w.clock.now).toEqual(PERIOD_START);
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.wallet.balanceCents = 0;
		w.clock.now = NEXT_MONTH;
		await w.service.renewCredits();
		expect((await w.credits.find(payer, "backup-storage"))?.status).toBe(
			"payment_needed"
		);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(10);
		w.clock.now = new Date(
			NEXT_MONTH.getTime() + (ADDON_CREDITS_GRACE_DAYS + 1) * DAY_MS
		);
		await w.service.renewCredits();
		expect((await w.credits.find(payer, "backup-storage"))?.status).toBe(
			"removed"
		);
		const dto = await w.service.dto(PAID);
		expect(dto.allowance.extraGb).toBe(0);
		expect(dto.addon?.payWith).toBeNull();
		expect(w.recordGb.at(-1)).toEqual({ gb: 0, serverId: payer.serverId });
		expect(w.activity.at(-1)).toMatchObject({
			metadata: { fromGb: 10, reason: "credits_ran_out", toGb: 0 },
			type: "server.backup_storage_changed",
		});
	});

	it("does nothing while another instance holds the renewal lease", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = NEXT_MONTH;
		const [first, second] = await Promise.all([
			w.service.renewCredits(),
			w.service.renewCredits(),
		]);
		expect([first.length, second.length].sort()).toEqual([0, 1]);
		expect(w.wallet.debits).toHaveLength(2);
	});
});
