import { describe, expect, it } from "bun:test";
import { backupStoragePrice } from "@alchemy/shared/backup-storage";

import {
	MID_PERIOD,
	PAID,
	PERIOD_START,
	refusal,
	remoteCopy,
	world,
} from "./helpers/backup-storage-world";

/**
 * Add-on backup storage quantity changes: plan billing writes units at the
 * minute they apply, credits charge or refund the minutes left in the paid
 * month (injected clock, fake wallet), billing off charges nothing.
 */

describe("quantity changes", () => {
	const halfMonth = (gb: number) =>
		Math.round((gb * backupStoragePrice().monthlyCents) / 2);

	it("with the plan: writes the GB at the minute they apply", async () => {
		const w = world();
		await w.service.setQuantity(PAID, { gb: 20, payWith: "plan" }, "owner-1");
		w.clock.now = MID_PERIOD;
		await w.service.setQuantity(PAID, { gb: 50 }, "owner-1");
		await w.service.setQuantity(PAID, { gb: 0 }, "owner-1");
		expect(w.billingState.writes).toEqual([
			{ at: PERIOD_START, units: 20 },
			{ at: MID_PERIOD, units: 50 },
			{ at: MID_PERIOD, units: 0 },
		]);
		expect(w.recordGb.map((entry) => entry.gb)).toEqual([20, 50, 0]);
		expect((await w.service.dto(PAID)).addon?.payWith).toBeNull();
	});

	it("with credits: charges the first month, then the difference for the minutes left", async () => {
		const w = world();
		const first = await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		expect(first.chargedCents).toBe(10 * backupStoragePrice().monthlyCents);
		w.clock.now = MID_PERIOD;
		const more = await w.service.setQuantity(PAID, { gb: 110 }, "owner-1");
		expect(more).toMatchObject({
			chargedCents: halfMonth(100),
			refundedCents: 0,
		});
		const fewer = await w.service.setQuantity(PAID, { gb: 60 }, "owner-1");
		expect(fewer).toMatchObject({
			chargedCents: 0,
			refundedCents: halfMonth(50),
		});
		const payer = { accountId: "owner-1", serverId: PAID._id.toString() };
		expect((await w.credits.find(payer, "backup-storage"))?.quantity).toBe(60);
	});

	it("with credits: 0 GB refunds the minutes left and stops the charges", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = MID_PERIOD;
		const removed = await w.service.setQuantity(PAID, { gb: 0 }, "owner-1");
		expect(removed.refundedCents).toBe(halfMonth(10));
		const payer = { accountId: "owner-1", serverId: PAID._id.toString() };
		expect((await w.credits.find(payer, "backup-storage"))?.status).toBe(
			"stopped"
		);
	});

	it("refuses more GB than the wallet can pay and keeps the old quantity", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.wallet.balanceCents = 0;
		w.clock.now = MID_PERIOD;
		const error = await refusal(
			w.service.setQuantity(PAID, { gb: 500 }, "owner-1")
		);
		expect(error.status).toBe(402);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(10);
	});

	it("asks how to pay when there are two ways, and refuses a switch while GB are on", async () => {
		const w = world();
		expect(
			(await refusal(w.service.setQuantity(PAID, { gb: 5 }, "owner-1"))).status
		).toBe(400);
		await w.service.setQuantity(PAID, { gb: 5, payWith: "plan" }, "owner-1");
		const error = await refusal(
			w.service.setQuantity(PAID, { gb: 6, payWith: "credits" }, "owner-1")
		);
		expect(error.status).toBe(400);
	});

	it("pays with credits only under subscription billing", async () => {
		const w = world({ billingMode: "subscription" });
		expect((await w.service.dto(PAID)).addon?.payModes).toEqual(["credits"]);
		const error = await refusal(
			w.service.setQuantity(PAID, { gb: 5, payWith: "plan" }, "owner-1")
		);
		expect(error.status).toBe(400);
	});

	it("charges nothing with billing off and still keeps the GB", async () => {
		const w = world({ billingMode: "disabled" });
		const result = await w.service.setQuantity(PAID, { gb: 25 }, "owner-1");
		expect(result).toMatchObject({ chargedCents: 0, refundedCents: 0 });
		expect(result.storage.allowance.extraGb).toBe(25);
		expect(result.storage.addon?.payWith).toBeNull();
		expect(w.billingState.writes).toEqual([]);
		expect(w.wallet.debits).toEqual([]);
	});

	it("two quick changes never both charge (Security B3)", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = MID_PERIOD;
		const results = await Promise.allSettled([
			w.service.setQuantity(PAID, { gb: 20 }, "owner-1"),
			w.service.setQuantity(PAID, { gb: 20 }, "owner-1"),
		]);
		expect(results.map((result) => result.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		expect(w.wallet.debits).toHaveLength(2);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(20);
	});

	it("numbers its wallet keys by change, never by the clock", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = MID_PERIOD;
		await w.service.setQuantity(PAID, { gb: 20 }, "owner-1");
		await w.service.setQuantity(PAID, { gb: 10 }, "owner-1");
		await w.service.setQuantity(PAID, { gb: 20 }, "owner-1");
		const keys = [...w.wallet.debits, ...w.wallet.refunds].map((m) => m.key);
		expect(keys.some((key) => key.includes(MID_PERIOD.toISOString()))).toBe(
			false
		);
		expect(new Set(keys).size).toBe(keys.length);
		// The second 10 to 20 GB is charged again, not taken for a retry.
		expect(w.wallet.debits).toHaveLength(3);
	});

	it("refunds the charge and keeps the old GB when they cannot be saved", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 10, payWith: "credits" },
			"owner-1"
		);
		w.clock.now = MID_PERIOD;
		const update = w.store.update.bind(w.store);
		let failed = false;
		w.store.update = (serverId, change) => {
			if (failed) {
				return update(serverId, change);
			}
			failed = true;
			return Promise.reject(new Error("database down"));
		};
		await expect(
			w.service.setQuantity(PAID, { gb: 110 }, "owner-1")
		).rejects.toThrow("database down");
		const charged = w.wallet.debits.at(-1);
		expect(w.wallet.refunds).toEqual([
			{ cents: halfMonth(100), key: `${charged?.key}:undo` },
		]);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(10);
		const payer = { accountId: "owner-1", serverId: PAID._id.toString() };
		expect((await w.credits.find(payer, "backup-storage"))?.quantity).toBe(10);
	});

	it("lowers the GB only as far as the offsite copies use, refunding nothing more (Security B4)", async () => {
		const w = world();
		await w.service.setQuantity(
			PAID,
			{ gb: 20, payWith: "credits" },
			"owner-1"
		);
		// The plan includes 10 GB; the copies use 25 GB.
		w.backups = [remoteCopy("a", 2, 15), remoteCopy("b", 3, 10)];
		w.clock.now = MID_PERIOD;
		const error = await refusal(
			w.service.setQuantity(PAID, { gb: 0 }, "owner-1")
		);
		expect(error).toMatchObject({ code: "backup_storage_in_use", status: 409 });
		expect(w.wallet.refunds).toEqual([]);
		expect((await w.service.dto(PAID)).allowance.extraGb).toBe(20);
		const lowered = await w.service.setQuantity(PAID, { gb: 15 }, "owner-1");
		// A refund rounds down to whole cents.
		expect(lowered.refundedCents).toBe(
			Math.floor((5 * backupStoragePrice().monthlyCents) / 2)
		);
	});

	it("refuses buying while the platform does not sell it, but lets GB be lowered", async () => {
		const w = world({ billingMode: "disabled", offered: false });
		const error = await refusal(
			w.service.setQuantity(PAID, { gb: 5 }, "owner-1")
		);
		expect(error.code).toBe("addon_not_offered");
		expect(
			(await w.service.setQuantity(PAID, { gb: 0 }, "owner-1")).storage
				.allowance.extraGb
		).toBe(0);
	});
});
