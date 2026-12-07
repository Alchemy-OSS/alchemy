import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { AddonCredits } from "@alchemy/db/models/addon-credits.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { BackupStorage } from "@alchemy/db/models/backup-storage.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type {
	BackupStorageDto,
	BackupStorageQuantityResponse,
} from "@alchemy/shared/backup-storage";
import { PLANS } from "@alchemy/shared/plans";

import { MongoAddonCreditsStore } from "../src/addons/credits-store";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Add-on backup storage through the routes and the MongoDB store: the
 * answer from backup records, settings and "keep" marks kept across
 * requests, and the refusals (trial server, add-on not sold yet).
 */

let mongo: TestMongo | null = null;

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await Promise.all([
			GameServer.deleteMany({}),
			BackupRecord.deleteMany({}),
			BackupStorage.deleteMany({}),
			ActivityLog.deleteMany({}),
			AddonCredits.deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);
const GB = 1024 ** 3;

async function paidServer() {
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, { planId: "spark" });
	const serverId = server._id.toString();
	await BackupRecord.create([
		{ backupId: "b-local", name: "Local", serverId, sizeBytes: 2 * GB },
		{
			backupId: "b-both",
			location: "both",
			name: "Both",
			s3Key: `game-backups/${serverId}/b-both.tar.gz`,
			serverId,
			sizeBytes: 3 * GB,
			uploadedAt: new Date(),
		},
	]);
	return { owner, path: `/api/servers/${serverId}/backup-storage`, serverId };
}

describe("backup storage routes", () => {
	itMongo(
		"answers the allowance and usage from the backup records",
		async () => {
			const t = createTestApp();
			const { owner, path } = await paidServer();
			const response = await t.request(owner, "GET", path);
			expect(response.status).toBe(200);
			const dto = (await response.json()) as BackupStorageDto;
			expect(dto.usage).toEqual({
				local: { bytes: 5 * GB, count: 2 },
				offsite: { bytes: 3 * GB, count: 1 },
			});
			expect(dto.allowance.keptBackups).toBe(PLANS.spark.backupSlots);
			expect(dto.autoOffsite).toBe(true);
			expect(dto.retention).toEqual({
				count: PLANS.spark.backupSlots,
				kind: "keep-last",
			});
			// No bucket in the test config: offsite copies are off and say why.
			expect(dto.offsite).toEqual({ enabled: false, reason: "not_configured" });
		}
	);

	itMongo("keeps settings and keep marks across requests", async () => {
		const t = createTestApp();
		const { owner, path } = await paidServer();
		const set = await t.request(owner, "PATCH", path, {
			autoOffsite: false,
			retention: { count: 1, kind: "keep-last" },
		});
		expect(set.status).toBe(200);
		const kept = await t.request(owner, "PATCH", `${path}/backups/b-both`, {
			keep: true,
		});
		expect(kept.status).toBe(200);
		const dto = (await (
			await t.request(owner, "GET", path)
		).json()) as BackupStorageDto;
		expect(dto.autoOffsite).toBe(false);
		expect(dto.retention).toEqual({ count: 1, kind: "keep-last" });
		expect(dto.keptBackupIds).toEqual(["b-both"]);
		const unkept = (await (
			await t.request(owner, "PATCH", `${path}/backups/b-both`, { keep: false })
		).json()) as BackupStorageDto;
		expect(unkept.keptBackupIds).toEqual([]);
		const missing = await t.request(owner, "PATCH", `${path}/backups/nope`, {
			keep: true,
		});
		expect(missing.status).toBe(404);
	});

	itMongo("refuses a rule the plan does not allow", async () => {
		const t = createTestApp();
		const { owner, path } = await paidServer();
		const response = await t.request(owner, "PATCH", path, {
			retention: { count: PLANS.spark.backupSlots + 1, kind: "keep-last" },
		});
		expect(response.status).toBe(400);
	});

	itMongo(
		"hides buying GB while the add-on is not released: 404 and no add-on section",
		async () => {
			const t = createTestApp();
			const { owner, path } = await paidServer();
			const quantity = await t.request(owner, "PATCH", `${path}/quantity`, {
				gb: 5,
			});
			expect(quantity.status).toBe(404);
			const { error } = (await quantity.json()) as { error: { code: string } };
			expect(error.code).toBe("not_found");
			const dto = (await (
				await t.request(owner, "GET", path)
			).json()) as BackupStorageDto;
			expect(dto.addon).toBeUndefined();
			expect(JSON.stringify(dto)).not.toContain("centsPerGbMonth");
		}
	);

	itMongo(
		"refuses buying GB while the add-on is not sold, accepts 0",
		async () => {
			const t = createTestApp({ released: () => true });
			const { owner, path } = await paidServer();
			const refused = await t.request(owner, "PATCH", `${path}/quantity`, {
				gb: 5,
			});
			expect(refused.status).toBe(409);
			const { error } = (await refused.json()) as { error: { code: string } };
			expect(error.code).toBe("addon_not_offered");
			const zero = await t.request(owner, "PATCH", `${path}/quantity`, {
				gb: 0,
			});
			expect(zero.status).toBe(200);
			const body = (await zero.json()) as BackupStorageQuantityResponse;
			expect(body.storage.allowance.extraGb).toBe(0);
		}
	);

	itMongo("refuses every change on a trial server", async () => {
		const t = createTestApp({ released: () => true });
		const owner = await createUser("trial-owner");
		const server = await createGameServer(owner.id, {
			planId: "spark",
			trial: {
				active: true,
				deletionWarnedAt: null,
				freeMinutesRemaining: 600,
				lastActiveAt: null,
				meteredThrough: null,
				upgradePlanId: null,
			},
		});
		const path = `/api/servers/${server._id.toString()}/backup-storage`;
		const settings = await t.request(owner, "PATCH", path, {
			autoOffsite: false,
		});
		expect(settings.status).toBe(409);
		const quantity = await t.request(owner, "PATCH", `${path}/quantity`, {
			gb: 0,
		});
		expect(quantity.status).toBe(409);
		const dto = (await (
			await t.request(owner, "GET", path)
		).json()) as BackupStorageDto;
		expect(dto.addon).toMatchObject({ available: false, reason: "trial" });
	});
});

describe("credit-paid add-ons in MongoDB", () => {
	itMongo(
		"keeps one subscription per server and add-on, and lists the due ones",
		async () => {
			const store = new MongoAddonCreditsStore();
			const payer = {
				accountId: "owner-1",
				serverId: "64f000000000000000000a01",
			};
			const subscription = {
				accountId: payer.accountId,
				addonId: "backup-storage",
				anchor: new Date("2026-11-01T00:00:00Z"),
				nextChargeAt: new Date("2026-12-01T00:00:00Z"),
				paymentNeededSince: null,
				periodsCharged: 1,
				quantity: 10,
				serverId: payer.serverId,
				status: "active" as const,
			};
			await store.save(subscription);
			await store.save({ ...subscription, paidQuantity: 20, quantity: 20 });
			expect(await AddonCredits.countDocuments({})).toBe(1);
			expect(await store.find(payer, "backup-storage")).toEqual({
				...subscription,
				paidQuantity: 20,
				quantity: 20,
			});
			expect(await store.due(new Date("2026-11-30T00:00:00Z"))).toEqual([]);
			expect(
				(await store.due(new Date("2026-12-01T00:00:00Z"))).map(
					(due) => due.quantity
				)
			).toEqual([20]);
			await store.save({ ...subscription, status: "stopped" });
			expect(await store.due(new Date("2027-01-01T00:00:00Z"))).toEqual([]);
		}
	);
});
