import { describe, expect } from "bun:test";

import { conflict } from "../src/lib/errors";
import type { StepDeps } from "../src/scheduler/steps";
import { createGameServer } from "./helpers/app";
import {
	backup,
	fake,
	run,
	schedulerMongoTest,
} from "./helpers/scheduler-steps-world";

/**
 * v4 F2 and the backup space add-on: the offsite copy of a scheduled backup,
 * asked for by the step (`offsite`) or made by itself (`autoOffsite`).
 */

const itMongo = schedulerMongoTest();

describe("scheduler steps: offsite copies", () => {
	itMongo("offsite copy: success, failure and not configured", async () => {
		const server = await createGameServer("owner");
		const serverId = server._id.toString();
		const uploads: unknown[] = [];
		const ok = fake({
			offsite: {
				enabled: true,
				rotateSchedule: () => Promise.resolve(1),
				upload: (...args: unknown[]) => {
					uploads.push(args);
					return Promise.resolve({}) as never;
				},
			} as unknown as StepDeps["offsite"],
		});
		ok.handlers["backup.create"] = () => backup();
		ok.handlers["backup.list"] = () => ({ backups: [] });
		const copied = await run(
			ok,
			serverId,
			[{ keepLast: 3, nameTemplate: "Nightly", offsite: true, type: "backup" }],
			{ id: "sched-2" }
		);
		expect(copied.outcome.status).toBe("succeeded");
		expect(copied.lines[0]).toBe(
			"[1/1] backup: Nightly (3 MiB); copied offsite (removed 1 older offsite copy)"
		);
		expect(uploads).toEqual([
			[serverId, "b-new", { reason: "schedule", scheduleId: "sched-2" }],
		]);

		const failing = fake({
			offsite: {
				enabled: true,
				rotateSchedule: () => Promise.resolve(0),
				// A plain Error maps to the generic message (no internals in run logs).
				upload: () => Promise.reject(new Error("bucket unreachable")),
			} as unknown as StepDeps["offsite"],
		});
		failing.handlers["backup.create"] = () => backup();
		const failed = await run(failing, serverId, [
			{ nameTemplate: "Nightly", offsite: true, type: "backup" },
		]);
		expect(failed.outcome.status).toBe("failed");
		expect(failed.lines[0]).toBe(
			"[1/1] backup: failed: Offsite copy failed: Internal server error"
		);

		const off = fake();
		off.handlers["backup.create"] = () => backup();
		const disabled = await run(off, serverId, [
			{ nameTemplate: "Nightly", offsite: true, type: "backup" },
		]);
		expect(disabled.lines[0]).toBe(
			"[1/1] backup: failed: Offsite backups are not configured on this platform"
		);
	});

	itMongo(
		"automatic offsite copy: a refusal keeps the run and the local backup",
		async () => {
			const server = await createGameServer("owner");
			const serverId = server._id.toString();
			const uploads: unknown[] = [];
			const full = "Backup space is full: this copy needs 11 GB of your 10 GB.";
			const refused = fake({
				offsite: {
					autoOffsite: () => Promise.resolve(true),
					enabled: true,
					rotateSchedule: () => Promise.resolve(0),
					upload: (...args: unknown[]) => {
						uploads.push(args);
						return Promise.reject(conflict(full, "backup_storage_full"));
					},
				} as unknown as StepDeps["offsite"],
			});
			refused.handlers["backup.create"] = () => backup();
			refused.handlers["backup.list"] = () => ({ backups: [backup()] });
			const result = await run(
				refused,
				serverId,
				[{ nameTemplate: "Nightly", type: "backup" }],
				{ id: "sched-3" }
			);
			expect(result.outcome.status).toBe("succeeded");
			expect(result.lines[0]).toBe(
				`[1/1] backup: Nightly (3 MiB); not copied offsite: ${full}`
			);
			expect(uploads).toEqual([
				[serverId, "b-new", { reason: "schedule", scheduleId: "sched-3" }],
			]);
			expect(
				refused.calls.filter((call) => call.method === "backup.delete")
			).toEqual([]);

			const off = fake({
				offsite: {
					autoOffsite: () => Promise.resolve(false),
					enabled: true,
					rotateSchedule: () => Promise.resolve(0),
					upload: () => Promise.reject(new Error("must not upload")),
				} as unknown as StepDeps["offsite"],
			});
			off.handlers["backup.create"] = () => backup();
			const local = await run(off, serverId, [
				{ nameTemplate: "Nightly", type: "backup" },
			]);
			expect(local.lines[0]).toBe("[1/1] backup: Nightly (3 MiB)");
		}
	);
});
