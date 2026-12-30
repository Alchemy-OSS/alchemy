import { afterAll, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { BackupsResponse } from "@alchemy/shared/backups-offsite";

import { startRestore } from "../src/services/background-restore";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { S3Stub } from "./helpers/s3-stub";
import { waitFor } from "./helpers/wait";

/**
 * #148: a restore answers within seconds. A long one goes on in the
 * background, and its end shows on the backup and in the activity log.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const BACKUP_ID = "bk_far";
const ANSWER_MS = 20;

describe("a restore of an offsite backup", () => {
	const s3 = new S3Stub();
	afterAll(() => s3.stop());

	/** A backup that is only offsite, on a server whose download is held. */
	async function world() {
		const { deps, request } = createTestApp({
			config: { backupS3: s3.start() },
		});
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const s3Key = `game-backups/${id}/${BACKUP_ID}.tar.gz`;
		s3.objects.set(s3Key, new Uint8Array([1, 2, 3, 4]));
		await BackupRecord.create({
			backupId: BACKUP_ID,
			location: "remote",
			name: "Nightly",
			s3Key,
			serverId: server._id,
			sizeBytes: 4,
			uploadedAt: new Date(),
		});
		const download = Promise.withResolvers<void>();
		const agent = new FakeAgent(deps.hub, id, {
			features: ["offsite-backups"],
			handlers: {
				"backup.fetch": async () => {
					await download.promise;
					return {
						createdAt: Date.now(),
						id: BACKUP_ID,
						name: "Nightly",
						sizeBytes: 4,
						status: "ready",
					};
				},
				"backup.list": () => ({ backups: [] }),
				"backup.restore": () => ({ ok: true }),
			},
		});
		await agent.connect();
		const called = (method: string) =>
			agent.calls.filter((call) => call.method === method).length;
		const record = () => BackupRecord.findOne({ backupId: BACKUP_ID }).lean();
		const start = (answerMs = ANSWER_MS) =>
			startRestore(deps, {
				answerMs,
				backupId: BACKUP_ID,
				server,
				userId: owner.id,
			});
		const failure = () =>
			waitFor(
				() =>
					ActivityLog.findOne({
						"metadata.failed": true,
						type: "backup.restore",
					}).lean(),
				{ message: "the failure in the activity log" }
			);
		return {
			agent,
			called,
			download,
			failure,
			id,
			owner,
			record,
			request,
			start,
		};
	}

	itMongo("answers while the download still runs, then finishes", async () => {
		const w = await world();
		await w.start();
		expect(w.called("backup.restore")).toBe(0);
		const listing = (await (
			await w.request(w.owner, "GET", `/api/servers/${w.id}/backups`)
		).json()) as BackupsResponse;
		expect(listing.backups[0]).toMatchObject({
			error: null,
			status: "fetching",
		});

		const second = await w.request(
			w.owner,
			"POST",
			`/api/servers/${w.id}/backups/${BACKUP_ID}/restore`
		);
		expect(second.status).toBe(409);
		expect(w.called("backup.fetch")).toBe(1);

		w.download.resolve();
		await waitFor(() => w.called("backup.restore") === 1, {
			message: "the restore after the download",
		});
		expect(await w.record()).toMatchObject({
			error: null,
			location: "both",
			status: "ready",
		});
	});

	itMongo("a download that fails later says so on the backup", async () => {
		const w = await world();
		await w.start();
		w.download.reject(new AgentRpcFailure("internal", "disk full"));
		const entry = await w.failure();
		expect(entry.message).toContain("Nightly");
		expect(entry.message).toContain("disk full");
		const record = await w.record();
		expect(record?.status).toBe("ready");
		expect(record?.error).toContain("Download to the server failed");
		expect(w.called("backup.restore")).toBe(0);
	});

	itMongo("a restore that is refused later says so on the backup", async () => {
		const w = await world();
		w.agent.handlers["backup.restore"] = () => {
			throw new AgentRpcFailure("internal", "broken archive");
		};
		await w.start();
		w.download.resolve();
		await w.failure();
		const record = await w.record();
		expect(record?.status).toBe("ready");
		expect(record?.error).toContain("Restore failed");
		expect(record?.error).toContain("broken archive");
	});

	itMongo("a failure before the answer reaches the caller", async () => {
		const w = await world();
		w.agent.handlers["backup.fetch"] = () => {
			throw new AgentRpcFailure("internal", "disk full");
		};
		await expect(w.start(5000)).rejects.toThrow("disk full");
		expect(await ActivityLog.countDocuments({})).toBe(0);
	});

	itMongo("a download that a restart cut off can start again", async () => {
		const w = await world();
		await BackupRecord.updateOne(
			{ backupId: BACKUP_ID },
			{ $set: { status: "fetching", updatedAt: new Date(0) } },
			{ timestamps: false }
		);
		w.download.resolve();
		await w.start(5000);
		expect(w.called("backup.restore")).toBe(1);
		expect((await w.record())?.location).toBe("both");
	});
});
