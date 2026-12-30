import { afterAll, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { BackupStorage } from "@alchemy/db/models/backup-storage.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { BackupStorageDto } from "@alchemy/shared/backup-storage";
import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";

import { registerMongoSuite } from "./helpers/mongo-suite";
import { ARCHIVE, offsiteWorld, readyBackup } from "./helpers/offsite-world";
import { S3Stub } from "./helpers/s3-stub";
import { waitFor } from "./helpers/wait";

/**
 * #198, #200 and #201: a new backup with an offsite copy, who made it, and
 * how long its "Always keep" mark lives.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, BackupStorage, GameServer],
});

const s3 = new S3Stub();
const bucket = s3.start();
afterAll(() => s3.stop());

type World = Awaited<ReturnType<typeof offsiteWorld>>;

/** Fills one more of the three offsite places of the plan. */
async function fillPlace(w: World, id: string) {
	s3.objects.set(w.keyOf(id), ARCHIVE);
	await w.record(id, {
		location: "remote",
		s3Key: w.keyOf(id),
		uploadedAt: new Date(),
	});
}

describe("a new backup with an offsite copy", () => {
	itMongo("is refused before it starts when every place is used", async () => {
		const w = await offsiteWorld(bucket);
		for (const id of ["bk_1", "bk_2", "bk_3"]) {
			await fillPlace(w, id);
		}
		w.agent.handlers["backup.create"] = () =>
			readyBackup("bk_new", { status: "creating" });
		await w.agent.connect();

		const refused = await w.request(w.owner, "POST", w.path, { offsite: true });
		expect(refused.status).toBe(409);
		const body = (await refused.json()) as { error: { code: string } };
		expect(body.error.code).toBe("backup_slots_full");
		expect(w.called("backup.create")).toEqual([]);

		// Without the wish for a copy the backup is made on the server only.
		const local = await w.request(w.owner, "POST", w.path, {});
		expect(local.status).toBe(201);
		expect(w.called("backup.create")).toHaveLength(1);
	});

	/** The last place is taken while the backup is made. */
	async function lateRefusal(answer: "creating" | "ready") {
		const w = await offsiteWorld(bucket);
		await fillPlace(w, "bk_1");
		await fillPlace(w, "bk_2");
		w.agent.handlers["backup.create"] = async () => {
			await fillPlace(w, "bk_3");
			w.onAgent.set("bk_new", readyBackup("bk_new"));
			return readyBackup("bk_new", { status: answer });
		};
		await w.agent.connect();
		const made = await w.request(w.owner, "POST", w.path, { offsite: true });
		if (answer === "creating") {
			await w.agent.event({ backup: readyBackup("bk_new"), event: "backup" });
		}
		return { status: made.status, w };
	}

	for (const answer of ["creating", "ready"] as const) {
		itMongo(`a copy that fails later is noted (${answer})`, async () => {
			const { status, w } = await lateRefusal(answer);
			expect(status).toBe(201);
			await waitFor(
				() => ActivityLog.exists({ type: "backup.failed" }).exec(),
				{ message: "the failure in the activity log" }
			);
			const listed = (await w.list()).backups.find(
				(backup) => backup.id === "bk_new"
			);
			expect(listed).toMatchObject({ location: "local", status: "ready" });
			expect(listed?.error).toContain("Offsite copy failed");
			expect(listed?.error).toContain("slots are in use");
		});
	}
});

describe("who made a backup", () => {
	for (const status of ["creating", "ready"] as const) {
		itMongo(`is known when the "${status}" event came first`, async () => {
			const w = await offsiteWorld(bucket);
			w.agent.handlers["backup.create"] = async () => {
				await w.agent.event({
					backup: readyBackup("bk_new", { status }),
					event: "backup",
				});
				return readyBackup("bk_new", { sizeBytes: 0, status: "creating" });
			};
			await w.agent.connect();
			const response = await w.request(w.owner, "POST", w.path, {
				offsite: false,
			});
			const dto = (await response.json()) as BackupRecordDto;
			expect(dto.createdBy).toEqual({ id: w.owner.id, name: w.owner.name });
			// The late answer does not take back the end of the backup.
			expect(dto.status).toBe(status);
			expect(await w.read("bk_new")).toMatchObject({
				createdBy: w.owner.id,
				status,
			});
		});
	}

	itMongo("stays known through later events", async () => {
		const w = await offsiteWorld(bucket);
		w.agent.handlers["backup.create"] = () =>
			readyBackup("bk_new", { status: "creating" });
		await w.agent.connect();
		await w.request(w.owner, "POST", w.path, { offsite: false });
		await w.agent.event({ backup: readyBackup("bk_new"), event: "backup" });
		expect(await w.read("bk_new")).toMatchObject({
			createdBy: w.owner.id,
			status: "ready",
		});
	});
});

describe('the "Always keep" mark', () => {
	/** A marked backup, on the server and offsite. */
	async function keptBackup() {
		const w = await offsiteWorld(bucket);
		s3.objects.set(w.keyOf("bk_keep"), ARCHIVE);
		await w.record("bk_keep", {
			localVerifiedAt: new Date(),
			location: "both",
			s3Key: w.keyOf("bk_keep"),
			uploadedAt: new Date(),
		});
		w.onAgent.set("bk_keep", readyBackup("bk_keep"));
		await w.agent.connect();
		const storage = `/api/servers/${w.id}/backup-storage`;
		await w.request(w.owner, "PATCH", `${storage}/backups/bk_keep`, {
			keep: true,
		});
		const marks = async () => {
			const response = await w.request(w.owner, "GET", storage);
			return ((await response.json()) as BackupStorageDto).keptBackupIds;
		};
		const remove = (scope: "all" | "local" | "remote") =>
			w.request(w.owner, "DELETE", `${w.path}/bk_keep?scope=${scope}`);
		return { ...w, marks, remove };
	}

	for (const [first, second] of [
		["remote", "local"],
		["local", "remote"],
	] as const) {
		itMongo(`outlives the ${first} copy, not the ${second} one`, async () => {
			const w = await keptBackup();
			await w.remove(first);
			expect(await w.marks()).toEqual(["bk_keep"]);
			await w.remove(second);
			expect(await w.read("bk_keep")).toBeNull();
			expect(await w.marks()).toEqual([]);
		});
	}

	itMongo("goes with a backup that is deleted everywhere", async () => {
		const w = await keptBackup();
		expect(await w.marks()).toEqual(["bk_keep"]);
		await w.remove("all");
		expect(await w.marks()).toEqual([]);
	});

	itMongo("goes when the server no longer has the only copy", async () => {
		const w = await keptBackup();
		await w.remove("remote");
		expect(await w.marks()).toEqual(["bk_keep"]);
		w.onAgent.clear();
		await w.list();
		expect(await w.marks()).toEqual([]);
	});
});
