/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import type { BackupRecordDto } from "@alchemy/shared/backups-offsite";
import { stripAnsi } from "./ansi";
import {
	addCreatedBackup,
	backupActions,
	LEGACY_OFFSITE_SUMMARY,
	mergeBackupRecord,
	mergeLocalBackup,
	normalizeBackups,
	normalizeCreatedBackup,
	removeBackupLocally,
	sortBackups,
} from "./backups";
import { connectView, stripDefaultPort } from "./connect";
import { appendPlainLog, consolePlaceholder, formatLocalEcho } from "./console";

function record(partial: Partial<BackupRecordDto>): BackupRecordDto {
	return {
		createdAt: "2026-10-01T10:00:00.000Z",
		createdBy: null,
		error: null,
		id: "b1",
		localVerifiedAt: "2026-10-01T10:00:00.000Z",
		location: "local",
		name: "Backup",
		remote: null,
		scheduleId: null,
		sha256: null,
		sizeBytes: 100,
		status: "ready",
		...partial,
	};
}

const OFFSITE_ON = {
	enabled: true,
	reason: null,
	retentionDays: 14,
	slots: 2,
	slotsUsed: 0,
} as const;

describe("backups (F2)", () => {
	test("normalizes a v3 body with numeric createdAt", () => {
		const view = normalizeBackups({
			backups: [
				{
					createdAt: Date.parse("2026-10-02T00:00:00.000Z"),
					id: "a",
					name: "A",
					sizeBytes: 5,
					status: "ready",
				},
			],
		});
		expect(view.agentOnline).toBe(true);
		expect(view.offsite).toEqual(LEGACY_OFFSITE_SUMMARY);
		expect(view.backups[0]).toMatchObject({
			createdAt: "2026-10-02T00:00:00.000Z",
			location: "local",
			remote: null,
		});
	});

	test("keeps v4 records, offsite summary and the offline flag", () => {
		const view = normalizeBackups({
			agentOnline: false,
			backups: [
				record({
					id: "r",
					location: "remote",
					remote: { expiresAt: null, uploadedAt: "2026-10-01T11:00:00.000Z" },
				}),
			],
			offsite: { ...OFFSITE_ON, slotsUsed: 1 },
		});
		expect(view.agentOnline).toBe(false);
		expect(view.offsite.slotsUsed).toBe(1);
		expect(view.backups[0]?.location).toBe("remote");
		expect(normalizeBackups(null).backups).toEqual([]);
		expect(normalizeCreatedBackup({ id: "x", name: "X" })?.status).toBe(
			"ready"
		);
	});

	test("merges record frames and recounts slots", () => {
		const prev = {
			agentOnline: true,
			backups: [record({ id: "a" })],
			offsite: OFFSITE_ON,
		};
		const uploaded = record({
			id: "a",
			location: "both",
			remote: { expiresAt: null, uploadedAt: "2026-10-01T11:00:00.000Z" },
		});
		const merged = mergeBackupRecord(prev, uploaded);
		expect(merged.found).toBe(true);
		expect(merged.next?.offsite.slotsUsed).toBe(1);
		const added = mergeBackupRecord(merged.next, record({ id: "b" }));
		expect(added.found).toBe(false);
		expect(added.next?.backups.map((b) => b.id)).toEqual(["b", "a"]);
		const deleted = mergeBackupRecord(added.next, uploaded, true);
		expect(deleted.next?.backups.map((b) => b.id)).toEqual(["b"]);
		expect(deleted.next?.offsite.slotsUsed).toBe(0);
		expect(mergeBackupRecord(undefined, uploaded).next).toBeUndefined();
	});

	test("the answer to a create never undoes a newer live record", () => {
		const empty = { agentOnline: true, backups: [], offsite: OFFSITE_ON };
		const creating = record({ id: "a", status: "creating" });
		const added = addCreatedBackup(empty, creating);
		expect(added?.backups.map((b) => b.status)).toEqual(["creating"]);
		const done = mergeBackupRecord(added, record({ id: "a" })).next;
		expect(addCreatedBackup(done, creating)).toBe(done);
		expect(addCreatedBackup(undefined, creating)).toBeUndefined();
	});

	test("local backup frames keep the offsite copy", () => {
		const prev = {
			agentOnline: true,
			backups: [
				record({
					id: "a",
					location: "both",
					remote: { expiresAt: null, uploadedAt: "2026-10-01T11:00:00.000Z" },
					status: "restoring",
				}),
			],
			offsite: { ...OFFSITE_ON, slotsUsed: 1 },
		};
		const { next } = mergeLocalBackup(prev, {
			createdAt: Date.parse("2026-10-01T10:00:00.000Z"),
			id: "a",
			name: "Backup",
			sizeBytes: 100,
			status: "ready",
		});
		expect(next?.backups[0]?.location).toBe("both");
		expect(next?.backups[0]?.remote).not.toBeNull();
		expect(next?.backups[0]?.status).toBe("ready");
	});

	test("deleting one copy keeps the other", () => {
		const both = record({
			location: "both",
			remote: { expiresAt: null, uploadedAt: "2026-10-01T11:00:00.000Z" },
		});
		const prev = {
			agentOnline: true,
			backups: [both],
			offsite: { ...OFFSITE_ON, slotsUsed: 1 },
		};
		expect(removeBackupLocally(prev, "b1", "local")?.backups[0]?.location).toBe(
			"remote"
		);
		const remoteGone = removeBackupLocally(prev, "b1", "remote");
		expect(remoteGone?.backups[0]?.location).toBe("local");
		expect(remoteGone?.offsite.slotsUsed).toBe(0);
		expect(removeBackupLocally(prev, "b1", "all")?.backups).toEqual([]);
	});

	test("row actions follow agent, feature and slots", () => {
		const view = { agentOnline: true, offsite: OFFSITE_ON };
		expect(backupActions(record({}), view)).toEqual({
			copyOffsite: true,
			download: false,
			restore: true,
		});
		const remote = record({
			location: "remote",
			remote: { expiresAt: null, uploadedAt: "2026-10-01T11:00:00.000Z" },
		});
		expect(backupActions(remote, { ...view, agentOnline: false })).toEqual({
			copyOffsite: false,
			download: true,
			restore: false,
		});
		expect(
			backupActions(record({}), {
				...view,
				offsite: { ...OFFSITE_ON, slotsUsed: 2 },
			}).copyOffsite
		).toBe(false);
		expect(backupActions(record({ status: "creating" }), view).restore).toBe(
			false
		);
	});

	test("sorts newest first", () => {
		const sorted = sortBackups([
			record({ createdAt: "2026-01-01T00:00:00.000Z", id: "old" }),
			record({ createdAt: "2026-05-01T00:00:00.000Z", id: "new" }),
		]);
		expect(sorted.map((b) => b.id)).toEqual(["new", "old"]);
	});
});

describe("console a11y (U5)", () => {
	test("local echo is dimmed and plain once stripped", () => {
		const echo = formatLocalEcho("  say hi ");
		expect(stripAnsi(echo)).toBe("> say hi");
		expect(echo).not.toBe(stripAnsi(echo));
	});

	test("the plain log strips ANSI, drops blanks and caps its length", () => {
		const first = appendPlainLog(
			[],
			["\u001b[32mhello\u001b[0m", "  ", "x"],
			0
		);
		expect(first.lines.map((l) => l.text)).toEqual(["hello", "x"]);
		expect(first.nextId).toBe(2);
		const capped = appendPlainLog(first.lines, ["a", "b"], first.nextId, 3);
		expect(capped.lines.map((l) => l.text)).toEqual(["x", "a", "b"]);
		expect(new Set(capped.lines.map((l) => l.id)).size).toBe(3);
	});

	test("short placeholders", () => {
		expect(consolePlaceholder(false, true)).toBe("Read-only console");
		expect(consolePlaceholder(true, true)).toBe("Enter a command");
		expect(consolePlaceholder(true, false)).toContain("Start the server");
	});
});

describe("connect card (U8)", () => {
	test("hides the default Java port only", () => {
		expect(stripDefaultPort("play.example.com:25565", "minecraft-java")).toBe(
			"play.example.com"
		);
		expect(stripDefaultPort("1.2.3.4:25570", "minecraft-java")).toBe(
			"1.2.3.4:25570"
		);
		expect(stripDefaultPort("[2001:db8::1]:25565", "minecraft-java")).toBe(
			"[2001:db8::1]"
		);
	});

	test("one view per game family", () => {
		expect(connectView({ connectAddress: null, gameId: "tf2" })).toEqual({
			kind: "pending",
		});
		expect(
			connectView({
				connectAddress: "mc.example.com:19132",
				gameId: "minecraft-bedrock",
			})
		).toEqual({ host: "mc.example.com", kind: "fields", port: "19132" });
		expect(
			connectView({
				connectAddress: "mc.example.com",
				gameId: "minecraft-bedrock",
			})
		).toMatchObject({ port: "19132" });
		expect(
			connectView({ connectAddress: "1.2.3.4:27015", gameId: "cs2" })
		).toMatchObject({ command: "connect 1.2.3.4:27015", kind: "command" });
	});
});
