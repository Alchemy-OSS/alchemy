import { afterAll, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { BackupsResponse } from "@alchemy/shared/backups-offsite";

import { startOffsiteCopy } from "../src/services/background-offsite-copy";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { AgentRpcFailure, FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { S3Stub } from "./helpers/s3-stub";
import { waitFor } from "./helpers/wait";

/**
 * #149: copying a backup offsite answers within seconds. A long copy goes on
 * in the background, and its end shows on the backup.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const BACKUP_ID = "bk_big";
const ANSWER_MS = 200;
const BYTES = new Uint8Array([1, 2, 3, 4]);

describe("a copy of a backup offsite", () => {
	const s3 = new S3Stub();
	afterAll(() => s3.stop());

	/** A ready local backup, on a server whose upload is held. */
	async function world() {
		const { deps, request } = createTestApp({
			config: { backupS3: s3.start() },
		});
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const upload = Promise.withResolvers<void>();
		const agent = new FakeAgent(deps.hub, id, {
			features: ["offsite-backups"],
			handlers: {
				"backup.list": () => ({
					backups: [
						{
							createdAt: Date.now(),
							id: BACKUP_ID,
							name: "Nightly",
							sizeBytes: BYTES.byteLength,
							status: "ready",
						},
					],
				}),
				"backup.upload": async (raw) => {
					await upload.promise;
					const { parts } = raw as {
						parts: { partNumber: number; url: string }[];
					};
					const sent: { etag: string; partNumber: number }[] = [];
					for (const { partNumber, url } of parts) {
						const response = await fetch(url, { body: BYTES, method: "PUT" });
						sent.push({
							etag: response.headers.get("etag") ?? "",
							partNumber,
						});
					}
					return { parts: sent, sizeBytes: BYTES.byteLength };
				},
			},
		});
		await agent.connect();
		const path = `/api/servers/${id}/backups`;
		const listed = async () => {
			const response = await request(owner, "GET", path);
			const { backups } = (await response.json()) as BackupsResponse;
			return backups[0];
		};
		const start = (answerMs = ANSWER_MS) =>
			startOffsiteCopy(deps, {
				answerMs,
				backupId: BACKUP_ID,
				serverId: id,
				userId: owner.id,
			});
		return { agent, listed, owner, path, request, start, upload };
	}

	itMongo("answers while the upload still runs, then finishes", async () => {
		const w = await world();
		expect(await w.start()).toMatchObject({
			error: null,
			id: BACKUP_ID,
			status: "uploading",
		});
		expect(await w.listed()).toMatchObject({ status: "uploading" });

		const second = await w.request(
			w.owner,
			"POST",
			`${w.path}/${BACKUP_ID}/offsite`
		);
		expect(second.status).toBe(409);

		w.upload.resolve();
		await waitFor(async () => (await w.listed())?.location === "both", {
			message: "the finished copy",
		});
		expect(await w.listed()).toMatchObject({ error: null, status: "ready" });
	});

	itMongo("a copy that fails later keeps its reason in the list", async () => {
		const w = await world();
		await w.start();
		w.upload.reject(new AgentRpcFailure("internal", "connection lost"));
		await waitFor(async () => (await w.listed())?.status === "ready", {
			message: "the end of the copy",
		});
		// Every reading takes over the server's own list, which knows no reason.
		await w.listed();
		const backup = await w.listed();
		expect(backup?.location).toBe("local");
		expect(backup?.error).toContain("Offsite copy failed");
		expect(backup?.error).toContain("connection lost");
		await waitFor(() => ActivityLog.findOne({ type: "backup.failed" }).lean(), {
			message: "the failure in the activity log",
		});
		expect(await ActivityLog.countDocuments({ type: "backup.failed" })).toBe(1);
	});

	itMongo("a short copy answers with its result", async () => {
		const w = await world();
		w.upload.resolve();
		expect(await w.start(5000)).toMatchObject({
			location: "both",
			status: "ready",
		});
	});

	itMongo("a failure before the answer reaches the caller", async () => {
		const w = await world();
		w.agent.handlers["backup.upload"] = () => {
			throw new AgentRpcFailure("internal", "connection lost");
		};
		await expect(w.start(5000)).rejects.toThrow("connection lost");
	});
});
