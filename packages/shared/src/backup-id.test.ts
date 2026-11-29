/**
 * Security audit 2026-11-27, item 8: a backup id from the agent becomes part
 * of an S3 object key, so only ids of the agent's own shape are accepted,
 * at the tunnel (`BackupSchema`) and again where the key is built.
 */
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";

import {
	BACKUP_ID_PATTERN,
	backupObjectKey,
	isBackupId,
	objectUrl,
	parseBackupS3Config,
} from "./backups-offsite";
import { AgentEventSchema, BackupSchema, RpcMethods } from "./protocol";

const SERVER_ID = "65a000000000000000000001";
const OTHER_SERVER_ID = "65a000000000000000000002";
const VALID_ID = "bk_mf3k2x1a_Ab3-_xYz";

const BAD_IDS = [
	`../${OTHER_SERVER_ID}/bk_x`,
	"../other/x",
	"",
	"bk_",
	"bk_../x",
	"bk_a/b",
	"bk_a\\b",
	"bk_a.b",
	"bk_a%2Fb",
	"bk_a b",
	"bk_a\n",
	"\nbk_a",
	"b1",
	"BK_abc",
	"xbk_abc",
	`bk_${"a".repeat(65)}`,
];

const backup = (id: unknown) => ({
	createdAt: 1,
	id,
	name: "Nightly",
	sizeBytes: 4,
	status: "ready",
});

const config = parseBackupS3Config({
	BACKUP_S3_ACCESS_KEY_ID: "AKIA",
	BACKUP_S3_BUCKET: "game-backups",
	BACKUP_S3_ENDPOINT: "https://fsn1.your-objectstorage.com/",
	BACKUP_S3_SECRET_ACCESS_KEY: "secret",
});
if (!config) {
	throw new Error("expected an offsite config");
}

describe("backup id pattern", () => {
	test("accepts the ids the agent generates", () => {
		// apps/agent/src/backups.ts: `bk_${Date.now().toString(36)}_${randomId(6)}`.
		for (let round = 0; round < 200; round += 1) {
			const random = randomBytes(6).toString("base64url");
			const id = `bk_${Date.now().toString(36)}_${random}`;
			expect(isBackupId(id)).toBe(true);
			expect(BackupSchema.safeParse(backup(id)).success).toBe(true);
		}
		for (const id of [VALID_ID, "bk_a", `bk_${"a".repeat(64)}`, "bk_-_"]) {
			expect(BACKUP_ID_PATTERN.test(id)).toBe(true);
			expect(BackupSchema.parse(backup(id)).id).toBe(id);
		}
	});

	test("rejects everything else", () => {
		for (const id of BAD_IDS) {
			expect(isBackupId(id)).toBe(false);
			expect(BackupSchema.safeParse(backup(id)).success).toBe(false);
		}
		for (const id of [undefined, null, 1, ["bk_a"], { id: "bk_a" }]) {
			expect(isBackupId(id)).toBe(false);
			expect(BackupSchema.safeParse(backup(id)).success).toBe(false);
		}
	});

	test("agent frames with a bad id are refused at the tunnel schemas", () => {
		const good = backup(VALID_ID);
		const bad = backup("../other/x");
		expect(RpcMethods["backup.create"].result.safeParse(good).success).toBe(
			true
		);
		expect(RpcMethods["backup.create"].result.safeParse(bad).success).toBe(
			false
		);
		expect(RpcMethods["backup.fetch"].result.safeParse(bad).success).toBe(
			false
		);
		expect(
			RpcMethods["backup.list"].result.safeParse({ backups: [good] }).success
		).toBe(true);
		expect(
			RpcMethods["backup.list"].result.safeParse({ backups: [good, bad] })
				.success
		).toBe(false);
		expect(
			AgentEventSchema.safeParse({ backup: good, event: "backup" }).success
		).toBe(true);
		expect(
			AgentEventSchema.safeParse({ backup: bad, event: "backup" }).success
		).toBe(false);
	});
});

describe("backupObjectKey", () => {
	test("builds the key of a valid id inside the server's prefix", () => {
		const key = backupObjectKey(config, SERVER_ID, VALID_ID);
		expect(key).toBe(`game-backups/${SERVER_ID}/${VALID_ID}.tar.gz`);
		expect(new URL(objectUrl(config, key)).pathname).toBe(
			`/game-backups/${SERVER_ID}/${VALID_ID}.tar.gz`
		);
	});

	test("throws on an id that is not a backup id", () => {
		for (const id of BAD_IDS) {
			expect(() => backupObjectKey(config, SERVER_ID, id)).toThrow(
				"Invalid backup id"
			);
		}
		expect(() => backupObjectKey(config, SERVER_ID, "")).toThrow();
		expect(() => backupObjectKey(config, SERVER_ID, "../other/x")).toThrow();
	});

	test("the refused shape is the one that reached another server's object", () => {
		// What the key and its URL would be without the check.
		const traversal = `game-backups/${SERVER_ID}/../${OTHER_SERVER_ID}/bk_x.tar.gz`;
		expect(new URL(objectUrl(config, traversal)).pathname).toBe(
			`/game-backups/${OTHER_SERVER_ID}/bk_x.tar.gz`
		);
		expect(() =>
			backupObjectKey(config, SERVER_ID, `../${OTHER_SERVER_ID}/bk_x`)
		).toThrow("Invalid backup id");
	});
});
