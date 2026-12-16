import { beforeEach, describe, expect, it } from "bun:test";
import type { AddonPrice } from "@alchemy/shared/addon-prices";
import {
	backupStorageOffered,
	backupStorageStatusSource,
} from "../src/addons/backup-storage";
import { paymentRequired } from "../src/lib/errors";
import { notificationForActivity } from "../src/notifications/activity-map";
import {
	day,
	GB,
	PAID,
	PRICE,
	refusal,
	remoteCopy,
	SPARK_KEPT,
	TRIAL_SERVER,
	type World,
	world,
} from "./helpers/backup-storage-world";

/**
 * Add-on backup storage without a database: the allowance refusal, the
 * retention rule, automatic copies, trial refusals and the registry status.
 * Quantity changes and billing: `backup-storage-billing.test.ts`.
 */

describe("a full allowance", () => {
	let w: World;
	beforeEach(() => {
		w = world();
		w.backups = [
			remoteCopy("b1", 1, 6),
			{
				createdAt: day(2),
				id: "b2",
				local: true,
				remote: false,
				sizeBytes: 40 * GB,
			},
		];
	});

	it("refuses the copy with a clear reason and records a backup.failed notification", async () => {
		const error = await refusal(w.service.assertRoom(PAID, "b2", 5 * GB, 0));
		expect(error.status).toBe(409);
		expect(error.code).toBe("backup_storage_full");
		expect(error.message).toContain("Local backups keep working");
		expect(w.activity).toHaveLength(1);
		expect(w.activity[0]).toMatchObject({
			metadata: {
				backupId: "b2",
				offsite: true,
				reason: "backup_storage_full",
			},
			type: "backup.failed",
		});
	});

	it("tells the owner once while the space stays full, and again after it had room", async () => {
		await refusal(w.service.assertRoom(PAID, "b2", 5 * GB, 0));
		await refusal(w.service.assertRoom(PAID, "b3", 5 * GB, 0));
		expect(w.activity.map((entry) => entry.metadata?.repeat)).toEqual([
			undefined,
			true,
		]);
		const [, second] = w.activity;
		expect(
			second && notificationForActivity({ ...second, createdAt: new Date() })
		).toBeNull();
		// A copy that fits ends the full period; the next refusal notifies again.
		await w.service.assertRoom(PAID, "b4", 1 * GB, 0);
		await refusal(w.service.assertRoom(PAID, "b5", 5 * GB, 0));
		const [, , last] = w.activity;
		expect(last?.metadata?.repeat).toBeUndefined();
		expect(
			last && notificationForActivity({ ...last, createdAt: new Date() })
		).toMatchObject({ event: "backup.failed" });
	});

	it("leaves local backups and settings alone when it refuses", async () => {
		const before = structuredClone(w.backups);
		await refusal(w.service.assertRoom(PAID, "b2", 5 * GB, 0));
		expect(w.backups).toEqual(before);
		expect(await w.store.get(PAID._id.toString())).toMatchObject({
			extraGb: 0,
			keptBackupIds: [],
		});
	});

	it("lets the copy in once extra GB are bought", async () => {
		await w.service.setQuantity(PAID, { gb: 5, payWith: "plan" }, "owner-1");
		await w.service.assertRoom(PAID, "b2", 5 * GB, 0);
		expect(
			w.activity.filter((entry) => entry.type === "backup.failed")
		).toEqual([]);
		const dto = await w.service.dto(PAID);
		expect(dto.allowance).toMatchObject({
			extraGb: 5,
			includedGb: 10,
			totalGb: 15,
		});
		expect(dto.usage.offsite).toEqual({ bytes: 6 * GB, count: 1 });
		expect(dto.usage.local).toEqual({ bytes: 46 * GB, count: 2 });
	});

	it("counts the copies a scheduled copy replaces", async () => {
		await w.service.assertRoom(PAID, "b2", 9 * GB, 6 * GB);
		expect(w.activity).toEqual([]);
	});
});

describe("retention after an offsite copy", () => {
	it("removes what the rule says, never the newest, a kept one or the copy just made", async () => {
		const w = world();
		w.backups = [1, 2, 3, 4, 5].map((n) => remoteCopy(`b${n}`, n, 1));
		const serverId = PAID._id.toString();
		await w.service.updateSettings(
			PAID,
			{ retention: { count: 1, kind: "keep-last" } },
			"owner-1"
		);
		await w.service.setKeep(PAID, "b1", true);
		const removed: string[] = [];
		const ids = await w.service.applyRetention(PAID, "b2", (id) => {
			removed.push(id);
			return Promise.resolve();
		});
		expect(ids).toEqual(["b4", "b3"]);
		expect(removed).toEqual(["b4", "b3"]);
		expect(w.activity.at(-1)).toMatchObject({
			message: "Retention rule removed 2 older offsite copies",
			metadata: { backupIds: ["b4", "b3"], scope: "remote" },
			serverId,
			type: "backup.delete",
		});
	});

	it("shows what the rule would remove next and removes nothing on a settings change", async () => {
		const w = world();
		w.backups = [1, 2, 3].map((n) => remoteCopy(`b${n}`, n, 1));
		const dto = await w.service.updateSettings(
			PAID,
			{ retention: { count: 1, kind: "keep-last" } },
			"owner-1"
		);
		expect(dto.retentionWouldRemove).toEqual(["b2", "b1"]);
		expect(w.backups).toHaveLength(3);
	});

	it("refuses a rule that keeps more than the plan", async () => {
		const w = world();
		const error = await refusal(
			w.service.updateSettings(
				PAID,
				{ retention: { count: SPARK_KEPT + 1, kind: "keep-last" } },
				"owner-1"
			)
		);
		expect(error.status).toBe(400);
		expect((await w.service.dto(PAID)).retention).toEqual({
			count: SPARK_KEPT,
			kind: "keep-last",
		});
	});

	it("refuses to mark a backup the server does not have", async () => {
		const w = world();
		const error = await refusal(w.service.setKeep(PAID, "missing", true));
		expect(error.status).toBe(404);
	});
});

describe("automatic offsite copies", () => {
	it("are on by default for a paid plan and follow the setting", async () => {
		const w = world();
		const serverId = PAID._id.toString();
		expect(await w.service.autoOffsite(serverId)).toBe(true);
		await w.service.updateSettings(PAID, { autoOffsite: false }, "owner-1");
		expect(await w.service.autoOffsite(serverId)).toBe(false);
	});

	it("never happen on a trial server", async () => {
		const w = world();
		expect(await w.service.autoOffsite(TRIAL_SERVER._id.toString())).toBe(
			false
		);
	});
});

describe("an owner with an unpaid invoice", () => {
	it("cannot add GB, but can give them back", async () => {
		let owes = false;
		const w = world({
			assertCanBuy: () =>
				owes ? Promise.reject(paymentRequired("owes")) : Promise.resolve(),
		});
		const set = (gb: number) =>
			w.service.setQuantity(PAID, { gb, payWith: "plan" }, "owner-1");
		await set(5);
		owes = true;
		expect((await refusal(set(6))).code).toBe("payment_required");
		await set(4);
		await set(0);
		expect(w.recordGb.map((entry) => entry.gb)).toEqual([5, 4, 0]);
	});
});

describe("a trial server", () => {
	it("is refused on every change and shows why", async () => {
		const w = world();
		for (const attempt of [
			w.service.setQuantity(
				TRIAL_SERVER,
				{ gb: 5, payWith: "plan" },
				"owner-2"
			),
			w.service.updateSettings(TRIAL_SERVER, { autoOffsite: false }, "owner-2"),
			w.service.setKeep(TRIAL_SERVER, "b1", true),
		]) {
			const error = await refusal(attempt);
			expect(error.status).toBe(409);
			expect(error.code).toBe("addon_not_offered");
		}
		expect(w.billingState.writes).toEqual([]);
		expect(w.wallet.debits).toEqual([]);
		const dto = await w.service.dto(TRIAL_SERVER);
		expect(dto.addon).toMatchObject({
			available: false,
			payModes: [],
			reason: "trial",
		});
		expect(dto.allowance.totalGb).toBe(0);
	});
});

describe("add-on registry status", () => {
	it("is sold only when the catalog lists it and the price file names the included GB", () => {
		expect(backupStorageOffered({ catalogAvailable: true, price: PRICE })).toBe(
			true
		);
		expect(
			backupStorageOffered({ catalogAvailable: false, price: PRICE })
		).toBe(false);
		const noAllowance: AddonPrice = {
			monthlyCents: PRICE.monthlyCents,
			unit: "gb",
		};
		expect(
			backupStorageOffered({ catalogAvailable: true, price: noAllowance })
		).toBe(false);
	});

	it("reports the GB from the server record, ignoring junk", () => {
		const { status } = backupStorageStatusSource;
		expect(status({ backupStorageGb: 40 } as never)).toEqual({
			count: 40,
			on: true,
		});
		expect(status({})).toEqual({ count: 0, on: false });
		expect(status({ backupStorageGb: "40" } as never)).toEqual({
			count: 0,
			on: false,
		});
	});
});
