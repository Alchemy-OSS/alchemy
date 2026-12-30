import { afterAll, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { registerMongoSuite } from "./helpers/mongo-suite";
import { ARCHIVE, offsiteWorld, readyBackup } from "./helpers/offsite-world";
import { S3_LAST_MODIFIED, S3Stub } from "./helpers/s3-stub";

/**
 * #186 and #187: what a restart of the API cuts off is given back, a running
 * transfer stays protected, and only `uploadedAt` proves an offsite copy.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const minutesAgo = (minutes: number) =>
	new Date(Date.now() - minutes * MINUTE_MS);

const s3 = new S3Stub();
const bucket = s3.start();
afterAll(() => s3.stop());

describe("transfers a restart cut off", () => {
	itMongo("an upload is given back and can be started again", async () => {
		const w = await offsiteWorld(bucket);
		w.onAgent.set("bk_cut", readyBackup("bk_cut"));
		await w.record("bk_cut", {
			localVerifiedAt: minutesAgo(60),
			s3Key: w.keyOf("bk_cut"),
			status: "uploading",
			updatedAt: minutesAgo(36),
			uploadId: "gone",
		});
		await w.agent.connect();

		const { backups, offsite } = await w.list();
		expect(offsite.slotsUsed).toBe(0);
		expect(backups).toHaveLength(1);
		expect(backups[0]).toMatchObject({
			location: "local",
			remote: null,
			status: "ready",
		});
		expect(backups[0]?.error).toContain("interrupted");
		expect(await w.read("bk_cut")).toMatchObject({
			s3Key: null,
			uploadId: null,
		});

		const again = await w.request(w.owner, "POST", `${w.path}/bk_cut/offsite`);
		expect(again.status).toBe(200);
		expect((await w.list()).backups[0]).toMatchObject({
			error: null,
			location: "both",
			status: "ready",
		});
	});

	itMongo("a download is given back and its copy stays", async () => {
		const w = await offsiteWorld(bucket);
		const uploadedAt = minutesAgo(600);
		s3.objects.set(w.keyOf("bk_far"), ARCHIVE);
		await w.record("bk_far", {
			location: "remote",
			s3Key: w.keyOf("bk_far"),
			status: "fetching",
			updatedAt: minutesAgo(126),
			uploadedAt,
		});
		await w.agent.connect();

		const { backups, offsite } = await w.list();
		expect(offsite.slotsUsed).toBe(1);
		expect(backups[0]).toMatchObject({ location: "remote", status: "ready" });
		expect(backups[0]?.error).toContain("interrupted");
		expect(await w.read("bk_far")).toMatchObject({
			s3Key: w.keyOf("bk_far"),
			uploadedAt,
		});
	});

	itMongo("a transfer that can still run stays protected", async () => {
		const w = await offsiteWorld(bucket);
		w.onAgent.set("bk_up", readyBackup("bk_up"));
		await w.record("bk_up", {
			localVerifiedAt: minutesAgo(60),
			s3Key: w.keyOf("bk_up"),
			status: "uploading",
			updatedAt: minutesAgo(33),
			uploadId: "running",
		});
		await w.record("bk_down", {
			location: "remote",
			s3Key: w.keyOf("bk_down"),
			status: "fetching",
			updatedAt: minutesAgo(120),
			uploadedAt: minutesAgo(600),
		});
		await w.agent.connect();

		await w.list();
		await w.deps.offsite.sweep();
		expect(await w.read("bk_up")).toMatchObject({
			error: null,
			s3Key: w.keyOf("bk_up"),
			status: "uploading",
			uploadId: "running",
		});
		expect(await w.read("bk_down")).toMatchObject({
			error: null,
			status: "fetching",
		});
	});

	itMongo("a download ends when the server lists the backup", async () => {
		const w = await offsiteWorld(bucket);
		await w.record("bk_far", {
			location: "remote",
			s3Key: w.keyOf("bk_far"),
			status: "fetching",
			updatedAt: minutesAgo(3),
			uploadedAt: minutesAgo(600),
		});
		await w.agent.connect();
		expect((await w.list()).backups[0]?.status).toBe("fetching");

		w.onAgent.set("bk_far", readyBackup("bk_far"));
		expect((await w.list()).backups[0]).toMatchObject({
			error: null,
			location: "both",
			status: "ready",
		});
	});

	itMongo("every finished batch of an upload is a sign of life", async () => {
		const w = await offsiteWorld(bucket);
		// 101 parts of 64 MiB: two calls to the agent.
		const sizeBytes = 101 * 64 * 1024 * 1024;
		w.onAgent.set("bk_big", readyBackup("bk_big", { sizeBytes }));
		const stale = minutesAgo(34);
		const seen: (Date | undefined)[] = [];
		w.agent.handlers["backup.upload"] = async (raw) => {
			seen.push((await w.read("bk_big"))?.updatedAt);
			await BackupRecord.updateOne(
				{ backupId: "bk_big" },
				{ $set: { updatedAt: stale } }
			).exec();
			const { parts } = raw as { parts: { partNumber: number }[] };
			return {
				parts: parts.map(({ partNumber }) => ({ etag: '"e"', partNumber })),
				sizeBytes,
			};
		};
		await w.agent.connect();

		const dto = await w.deps.offsite.upload(w.id, "bk_big");
		expect(dto).toMatchObject({ location: "both", status: "ready" });
		expect(seen).toHaveLength(2);
		expect(seen[1]?.getTime()).toBeGreaterThan(stale.getTime());
	});
});

describe("a copy without proof", () => {
	itMongo("is never offered, and goes once the bucket has none", async () => {
		const w = await offsiteWorld(bucket);
		await w.record("bk_half", {
			location: "remote",
			s3Key: w.keyOf("bk_half"),
			updatedAt: minutesAgo(600),
		});

		const asleep = await w.list();
		expect(asleep.backups).toEqual([]);
		expect(asleep.offsite.slotsUsed).toBe(0);
		const download = await w.request(
			w.owner,
			"GET",
			`${w.path}/bk_half/download`
		);
		expect(download.status).toBe(404);

		await w.agent.connect();
		const restore = await w.request(
			w.owner,
			"POST",
			`${w.path}/bk_half/restore`
		);
		expect(restore.status).toBe(404);
		expect(w.called("backup.fetch")).toEqual([]);
		expect(w.called("backup.restore")).toEqual([]);

		await w.list();
		expect(await w.read("bk_half")).toBeNull();
	});

	itMongo("is a real copy when the bucket has the archive", async () => {
		const w = await offsiteWorld(bucket);
		for (const id of ["bk_gone", "bk_here"]) {
			s3.objects.set(w.keyOf(id), ARCHIVE);
		}
		await w.record("bk_gone", {
			location: "remote",
			s3Key: w.keyOf("bk_gone"),
			updatedAt: minutesAgo(600),
		});
		await w.record("bk_here", {
			localVerifiedAt: minutesAgo(600),
			s3Key: w.keyOf("bk_here"),
			updatedAt: minutesAgo(600),
		});
		w.onAgent.set("bk_here", readyBackup("bk_here"));
		await w.agent.connect();

		const { offsite } = await w.list();
		expect(offsite.slotsUsed).toBe(2);
		expect(await w.read("bk_here")).toMatchObject({ location: "both" });
		const gone = await w.read("bk_gone");
		expect(gone).toMatchObject({
			location: "remote",
			s3Key: w.keyOf("bk_gone"),
			uploadedAt: S3_LAST_MODIFIED,
		});
		// An old archive that is found again gets its full time from today.
		expect(gone?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 6 * DAY_MS);
		expect(s3.objects.has(w.keyOf("bk_gone"))).toBe(true);
	});

	itMongo("stays as it is while the bucket leaves a doubt", async () => {
		const w = await offsiteWorld(bucket);
		s3.objects.set(w.keyOf("bk_size"), new Uint8Array([1]));
		await w.record("bk_size", {
			location: "remote",
			s3Key: w.keyOf("bk_size"),
		});
		const before = await w.read("bk_size");
		await w.agent.connect();
		await w.list();
		expect(await w.read("bk_size")).toEqual(before);
		expect(s3.objects.has(w.keyOf("bk_size"))).toBe(true);
	});

	itMongo("stays as it is while the bucket does not answer", async () => {
		const w = await offsiteWorld({ ...bucket, endpoint: "http://127.0.0.1:1" });
		await w.record("bk_wait", {
			location: "remote",
			s3Key: w.keyOf("bk_wait"),
		});
		const before = await w.read("bk_wait");
		await w.agent.connect();
		const { backups } = await w.list();
		expect(backups).toEqual([]);
		expect(await w.read("bk_wait")).toEqual(before);
	});

	itMongo("is found by the nightly sweep as well", async () => {
		const w = await offsiteWorld(bucket);
		s3.objects.set(w.keyOf("bk_done"), ARCHIVE);
		// Cut off between the end of the upload and the save of it.
		await w.record("bk_done", {
			localVerifiedAt: minutesAgo(60),
			s3Key: w.keyOf("bk_done"),
			status: "uploading",
			updatedAt: minutesAgo(36),
			uploadId: "completed",
		});
		expect(await w.deps.offsite.sweep()).toMatchObject({
			expired: 0,
			orphaned: 0,
		});
		expect(await w.read("bk_done")).toMatchObject({
			error: null,
			location: "both",
			status: "ready",
			uploadedAt: S3_LAST_MODIFIED,
			uploadId: null,
		});
		expect(s3.objects.has(w.keyOf("bk_done"))).toBe(true);
	});
});
