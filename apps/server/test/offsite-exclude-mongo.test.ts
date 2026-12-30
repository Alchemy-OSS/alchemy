import { afterAll, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	offsiteWorld,
	readyBackup,
	uploadArchive,
} from "./helpers/offsite-world";
import { S3Stub } from "./helpers/s3-stub";

/**
 * #189: what a backup leaves out goes with its offsite copy and comes back
 * with the download, so a restore keeps the files the archive never had.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer],
});

const EXCLUDE = { patterns: ["*.bak"], presets: ["logs"] };

const s3 = new S3Stub();
const bucket = s3.start();
afterAll(() => s3.stop());

/** Copies a backup offsite, loses the local one and restores the copy. */
async function restoredFromOffsite(exclude?: typeof EXCLUDE) {
	const w = await offsiteWorld(bucket);
	w.onAgent.set("bk_world", readyBackup("bk_world"));
	w.agent.handlers["backup.upload"] = async (raw) => ({
		...(await uploadArchive(raw)),
		...(exclude ? { exclude } : {}),
	});
	await w.agent.connect();
	await w.deps.offsite.upload(w.id, "bk_world");
	w.onAgent.clear();
	const { backups } = await w.list();
	const response = await w.request(
		w.owner,
		"POST",
		`${w.path}/bk_world/restore`
	);
	return {
		location: backups[0]?.location,
		params: w.called("backup.fetch")[0],
		record: await w.read("bk_world"),
		restored: w.called("backup.restore").length,
		status: response.status,
	};
}

describe("the exclude list of an offsite copy", () => {
	itMongo("is kept with the copy and sent with the download", async () => {
		const { location, params, record, restored, status } =
			await restoredFromOffsite(EXCLUDE);
		expect(location).toBe("remote");
		expect(status).toBe(200);
		expect(restored).toBe(1);
		expect(record?.exclude).toMatchObject(EXCLUDE);
		expect(params?.exclude).toEqual(EXCLUDE);
	});

	itMongo("is left out when the agent did not report one", async () => {
		const { params, record, restored } = await restoredFromOffsite();
		expect(restored).toBe(1);
		expect(record?.exclude ?? null).toBeNull();
		expect(params).toBeDefined();
		expect(params).not.toHaveProperty("exclude");
	});
});
