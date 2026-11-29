import { describe, expect, test } from "bun:test";
import { BACKUP_CHANGES_RPC_TIMEOUT_MS } from "@alchemy/shared/backup-changes";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import {
	checkBackupChanges,
	finishedRunStatus,
	skippedBackupCount,
} from "../src/scheduler/backup-changes";
import type { StepDeps } from "../src/scheduler/steps";
import { RpcError } from "../src/tunnel/rpc";

/**
 * Parity gap 5: the "only if something changed" check of a backup step
 * (no database). The run log and rotation tests are in
 * scheduler-backup-changes-mongo.test.ts.
 */

interface Call {
	method: string;
	options?: { timeoutMs?: number };
	params: Record<string, unknown>;
}

function fakeHub(
	answer: () => unknown,
	features = ["backup-changes", "disk-events"]
) {
	const calls: Call[] = [];
	const hub: Pick<StepDeps["hub"], "call" | "hasFeature"> = {
		call: ((
			_id: string,
			method: string,
			params: Record<string, unknown>,
			options?: { timeoutMs?: number }
		) => {
			calls.push({ method, options, params });
			try {
				return Promise.resolve(answer());
			} catch (error) {
				return Promise.reject(error);
			}
		}) as StepDeps["hub"]["call"],
		hasFeature: (_id, feature) => features.includes(feature),
	};
	return { calls, hub };
}

const step = (
	fields: Partial<Extract<ScheduleStep, { type: "backup" }>> = {}
): Extract<ScheduleStep, { type: "backup" }> => ({
	keepLast: 3,
	nameTemplate: "Nightly",
	onlyIfChanged: true,
	type: "backup",
	...fields,
});

const schedule = { id: "sched-1", serverId: "srv-1" };

describe("checkBackupChanges", () => {
	test("option off: no agent call, backs up", async () => {
		const { calls, hub } = fakeHub(() => ({ changed: false, reason: "x" }));
		expect(
			await checkBackupChanges(
				hub,
				schedule,
				step({ onlyIfChanged: undefined })
			)
		).toEqual({ note: null, skip: false });
		expect(calls).toEqual([]);
	});

	test("nothing changed: skips with the reason in plain words", async () => {
		const { calls, hub } = fakeHub(() => ({
			changed: false,
			reason: "only_game_saves",
		}));
		const check = await checkBackupChanges(hub, schedule, step());
		expect(check).toEqual({
			line: "Skipped: nothing changed (nobody played since the last backup)",
			skip: true,
		});
		expect(calls).toEqual([
			{
				method: "backup.changes",
				options: { timeoutMs: BACKUP_CHANGES_RPC_TIMEOUT_MS },
				params: { scheduleId: "sched-1" },
			},
		]);
	});

	test("changed: backs up and says why", async () => {
		const { hub } = fakeHub(() => ({
			changed: true,
			reason: "files_changed",
		}));
		expect(await checkBackupChanges(hub, schedule, step())).toEqual({
			note: "checked for changes: files changed while players were online",
			skip: false,
		});
	});

	test("an unknown reason from a newer agent is shown as is", async () => {
		const { hub } = fakeHub(() => ({ changed: false, reason: "new_reason" }));
		const check = await checkBackupChanges(hub, schedule, step());
		expect(check).toEqual({
			line: "Skipped: nothing changed (new_reason)",
			skip: true,
		});
	});

	test("an old agent or a run without a schedule id backs up", async () => {
		const old = fakeHub(
			() => ({ changed: false, reason: "x" }),
			["disk-events"]
		);
		const fromOld = await checkBackupChanges(old.hub, schedule, step());
		expect(fromOld.skip).toBe(false);
		expect(old.calls).toEqual([]);

		const current = fakeHub(() => ({ changed: false, reason: "x" }));
		const noId = await checkBackupChanges(
			current.hub,
			{ serverId: "srv-1" },
			step()
		);
		expect(noId.skip).toBe(false);
		expect(current.calls).toEqual([]);
	});

	test("a failed or timed out check backs up", async () => {
		for (const error of [
			new RpcError("timeout", "RPC timed out"),
			new RpcError("agent_offline", "Agent is not connected"),
			new Error("boom"),
		]) {
			const { hub } = fakeHub(() => {
				throw error;
			});
			expect(await checkBackupChanges(hub, schedule, step())).toEqual({
				note: "could not check for changes, backed up to be safe",
				skip: false,
			});
		}
	});
});

describe("run status with skipped backups", () => {
	test("only skipped backup steps count as skips", () => {
		expect(skippedBackupCount(step(), "Skipped: nothing changed (x)")).toBe(1);
		expect(skippedBackupCount(step(), "Nightly (3 MiB)")).toBe(0);
		expect(
			skippedBackupCount(
				{ command: "say Skipped: nothing changed", type: "command" },
				"Skipped: nothing changed"
			)
		).toBe(0);
	});

	test("a run is skipped only when every step was a skipped backup", () => {
		expect(finishedRunStatus(1, 1)).toBe("skipped");
		expect(finishedRunStatus(2, 2)).toBe("skipped");
		expect(finishedRunStatus(2, 1)).toBe("succeeded");
		expect(finishedRunStatus(1, 0)).toBe("succeeded");
		expect(finishedRunStatus(0, 0)).toBe("succeeded");
	});
});
