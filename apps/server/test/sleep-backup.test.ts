import { describe, expect, test } from "bun:test";
import type { ProvisionJobDoc } from "@alchemy/db/models/provision-job.model";
import type { Backup } from "@alchemy/shared/protocol";
import {
	AUTO_SLEEP_BACKUP_KEEP_LAST,
	AUTO_SLEEP_BACKUP_SCHEDULE_ID,
} from "@alchemy/shared/schedules";

import type { JobLog } from "../src/provisioner/job-log";
import type { PrepareShutdownOutcome } from "../src/provisioner/vm-shutdown";
import {
	type ProvisionerDeps,
	ProvisionerWorker,
} from "../src/provisioner/worker";
import { ServerBus } from "../src/realtime/bus";
import type { ActivityInput } from "../src/services/activity";
import { PLAN_CHANGE_REASON } from "../src/services/plan-change";
import {
	autoBackupsToFree,
	autoBackupsToRotate,
	diskTooFull,
	SLEEP_BACKUP_MADE_TYPE,
	SLEEP_BACKUP_SKIPPED_TYPE,
	type SleepBackupDeps,
	type SleepBackupServer,
	SleepBackupService,
	sleepBackupBudgetMs,
	sleepBackupName,
} from "../src/services/sleep-backup";
import { RpcError } from "../src/tunnel/rpc";

/**
 * v8: the backup before sleep (services/sleep-backup.ts) with a fake agent
 * and clock, and its hook in the provisioner worker. No MongoDB.
 */

const SERVER_ID = "507f1f77bcf86cd799439011";
const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const VM_CREATED_AT = new Date("2026-11-28T10:00:00.000Z");

/** Epoch ms `minutes` (and `seconds`) after the VM was created. */
function at(minutes: number, seconds = 0): number {
	return VM_CREATED_AT.getTime() + minutes * 60_000 + seconds * 1000;
}

function backup(fields: Partial<Backup> = {}): Backup {
	return {
		createdAt: at(0),
		id: "b",
		name: "Backup",
		sizeBytes: 50 * MIB,
		status: "ready",
		...fields,
	};
}

function auto(id: string, createdAt: number): Backup {
	return backup({ createdAt, id, scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID });
}

interface Agent {
	activity: ActivityInput[];
	backups: Backup[];
	calls: {
		method: string;
		params: Record<string, unknown>;
		timeoutMs: number | undefined;
	}[];
	changed: boolean;
	clock: number;
	connected: boolean;
	/** What `backup.create` does. */
	create: "creating" | "event" | "failed" | "ready" | "too_large";
	features: Set<string>;
	lines: string[];
	stats: { diskTotalBytes: number; diskUsedBytes: number } | null;
}

/** Status of the backup `backup.create` answers with. */
const CREATE_STATUS: Record<Agent["create"], Backup["status"]> = {
	creating: "creating",
	event: "creating",
	failed: "failed",
	ready: "ready",
	too_large: "failed",
};

function setup(fields: Partial<Agent> = {}) {
	const bus = new ServerBus();
	const agent: Agent = {
		activity: [],
		backups: [],
		calls: [],
		changed: true,
		clock: at(12),
		connected: true,
		create: "ready",
		features: new Set(["disk-events"]),
		lines: [],
		stats: { diskTotalBytes: 100 * GIB, diskUsedBytes: 10 * GIB },
		...fields,
	};
	let created = 0;
	const handlers: Record<string, (params: Record<string, unknown>) => unknown> =
		{
			"backup.create": (params) => {
				if (agent.create === "too_large") {
					throw new RpcError("too_large", "Not enough free disk space");
				}
				created += 1;
				const made = backup({
					createdAt: agent.clock,
					id: `new-${created}`,
					name: String(params.name),
					scheduleId: params.scheduleId as string | undefined,
					sizeBytes: 80 * MIB,
					status: CREATE_STATUS[agent.create],
				});
				agent.backups.push(made);
				if (agent.create === "event") {
					// Ready arrives as a `backup` event after the create answered.
					queueMicrotask(() => {
						const ready = { ...made, status: "ready" as const };
						agent.backups = agent.backups.map((b) =>
							b.id === made.id ? ready : b
						);
						bus.publish(SERVER_ID, { backup: ready, type: "backup" });
					});
				}
				return made;
			},
			"backup.delete": (params) => {
				agent.backups = agent.backups.filter((b) => b.id !== params.id);
				return { ok: true };
			},
			"backup.list": () => {
				if (agent.create === "creating") {
					// The archive is still being written: a minute goes by per poll.
					agent.clock += 60_000;
				}
				return { backups: [...agent.backups] };
			},
			"status.get": () => ({ state: "running", stats: agent.stats }),
		};
	const hub = {
		call: ((
			_id: string,
			method: string,
			params: Record<string, unknown>,
			options?: { timeoutMs?: number }
		) => {
			agent.calls.push({ method, params, timeoutMs: options?.timeoutMs });
			if (!agent.connected) {
				return Promise.reject(
					new RpcError("agent_offline", "Agent is not connected")
				);
			}
			try {
				const handler = handlers[method];
				return Promise.resolve(handler ? handler(params) : { ok: true });
			} catch (error) {
				return Promise.reject(error);
			}
		}) as SleepBackupDeps["hub"]["call"],
		hasFeature: (_id: string, feature: string) =>
			agent.connected && agent.features.has(feature),
		isConnected: () => agent.connected,
	} as SleepBackupDeps["hub"];
	const service = new SleepBackupService({
		bus,
		changedSince: () => Promise.resolve(agent.changed),
		hub,
		logActivity: (entry) => {
			agent.activity.push(entry);
			return Promise.resolve();
		},
		now: () => agent.clock,
		pollMs: 1,
	});
	const server: SleepBackupServer = {
		_id: { toString: () => SERVER_ID },
		vmCreatedAt: VM_CREATED_AT,
	};
	const run = (overrides: Partial<SleepBackupServer> = {}) =>
		service.run({ ...server, ...overrides }, (text) => agent.lines.push(text));
	const methods = () => agent.calls.map((call) => call.method);
	return { agent, bus, methods, run };
}

describe("v8: billed-hour budget of the backup before sleep", () => {
	test("idle sleep 5 minutes before the hour leaves 2 min 26 s", () => {
		// Idle sleep is decided at minute 55, the job starts 4 s later: 296 s
		// to the hour end, 150 s kept for the shutdown.
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(55, 4))).toBe(146_000);
		// The second billed hour behaves the same way.
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(115, 4))).toBe(146_000);
	});

	test("early in the hour the budget is capped at 10 minutes", () => {
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(12))).toBe(600_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(0))).toBe(600_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(62))).toBe(600_000);
	});

	test("below 30 s there is no backup", () => {
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(57))).toBe(30_000);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(57, 31))).toBe(0);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(59, 59))).toBe(0);
		// Exactly on the hour: the next hour is already started (0 left).
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(60))).toBe(0);
	});

	test("an unknown or future VM start gives no budget", () => {
		expect(sleepBackupBudgetMs(null, at(12))).toBe(0);
		expect(sleepBackupBudgetMs(undefined, at(12))).toBe(0);
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(-1))).toBe(0);
	});

	test("the budget plus the shutdown reserve never passes the hour end", () => {
		for (let second = 0; second < 3600 * 3; second += 7) {
			const now = at(0, second);
			const budget = sleepBackupBudgetMs(VM_CREATED_AT, now);
			if (budget === 0) {
				continue;
			}
			const hourEnd = at(Math.ceil(second / 3600 || 1) * 60);
			expect(now + budget + 150_000).toBeLessThanOrEqual(hourEnd);
		}
	});

	test("names say when", () => {
		expect(sleepBackupName(Date.parse("2026-11-28T21:40:12Z"))).toBe(
			"Before sleep 2026-11-28 21:40 UTC"
		);
	});
});

describe("v8: rotation and slots", () => {
	test("rotation keeps the newest 3 automatic backups only", () => {
		const backups = [
			auto("a1", 100),
			auto("a2", 200),
			auto("a3", 300),
			auto("a4", 400),
			auto("a5", 500),
			backup({ createdAt: 50, id: "manual" }),
			backup({
				createdAt: 60,
				id: "sched",
				scheduleId: "64b7f0c2a1b2c3d4e5f60789",
			}),
			backup({
				createdAt: 70,
				id: "auto-failed",
				scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID,
				status: "failed",
			}),
		];
		expect(AUTO_SLEEP_BACKUP_KEEP_LAST).toBe(3);
		expect(autoBackupsToRotate(backups).map((b) => b.id)).toEqual(["a2", "a1"]);
	});

	test("one slot always stays free for the owner", () => {
		const manual = (n: number) =>
			Array.from({ length: n }, (_, i) =>
				backup({ createdAt: 1000 + i, id: `m${i}` })
			);
		// 17 used: the new one makes 18, 2 slots stay free.
		expect(autoBackupsToFree(manual(17))).toEqual([]);
		// 18 used: the new one would leave 1 free; still fine.
		expect(autoBackupsToFree(manual(18))).toEqual([]);
		// 19 used with automatic ones: the oldest automatic one goes first.
		expect(
			autoBackupsToFree([...manual(17), auto("a1", 1), auto("a2", 2)])?.map(
				(b) => b.id
			)
		).toEqual(["a1"]);
		// 19 used by the owner alone: nothing may be deleted, so no backup.
		expect(autoBackupsToFree(manual(19))).toBeNull();
		// Failed entries do not use a slot.
		expect(
			autoBackupsToFree([...manual(18), backup({ id: "f", status: "failed" })])
		).toEqual([]);
	});

	test("disk thresholds follow the agent's", () => {
		expect(
			diskTooFull({ diskTotalBytes: 100 * GIB, diskUsedBytes: 98 * GIB }, 0)
		).toBe("the disk is 98% full");
		// 10% of the Volume must stay free.
		expect(
			diskTooFull({ diskTotalBytes: 100 * GIB, diskUsedBytes: 91 * GIB }, 0)
		).toBe("there is not enough free disk space");
		// 1.2x the last backup when that is more.
		expect(
			diskTooFull(
				{ diskTotalBytes: 100 * GIB, diskUsedBytes: 80 * GIB },
				17 * GIB
			)
		).toBe("there is not enough free disk space");
		expect(
			diskTooFull(
				{ diskTotalBytes: 100 * GIB, diskUsedBytes: 80 * GIB },
				16 * GIB
			)
		).toBeNull();
		expect(diskTooFull(null, 0)).toBeNull();
	});
});

describe("v8: backup before sleep", () => {
	test("makes a tagged backup, rotates, and logs one activity line", async () => {
		const { agent, run } = setup({
			backups: [
				auto("a1", at(-300)),
				auto("a2", at(-200)),
				auto("a3", at(-100)),
				backup({ createdAt: at(-400), id: "manual" }),
				backup({
					createdAt: at(-500),
					id: "sched",
					scheduleId: "64b7f0c2a1b2c3d4e5f60789",
				}),
			],
			create: "event",
		});
		expect(await run()).toBe("made");
		const create = agent.calls.find((call) => call.method === "backup.create");
		expect(create?.params).toEqual({
			name: "Before sleep 2026-11-28 10:12 UTC",
			scheduleId: AUTO_SLEEP_BACKUP_SCHEDULE_ID,
		});
		expect(agent.backups.map((b) => b.id).sort()).toEqual(
			["a2", "a3", "manual", "new-1", "sched"].sort()
		);
		expect(agent.activity).toHaveLength(1);
		expect(agent.activity[0]).toMatchObject({
			message:
				'Automatic backup before sleep made: "Before sleep 2026-11-28 10:12 UTC" (80 MiB)',
			serverId: SERVER_ID,
			type: SLEEP_BACKUP_MADE_TYPE,
			userId: null,
		});
		expect(agent.lines.at(-1)).toBe(
			'Backup before sleep "Before sleep 2026-11-28 10:12 UTC" ready (80 MiB); removed 1 older automatic backup.'
		);
	});

	test("the first backup is made even without player data", async () => {
		const { agent, run } = setup({ changed: false });
		expect(await run()).toBe("made");
		expect(agent.backups.map((b) => b.id)).toEqual(["new-1"]);
	});

	test("budget exceeded: stops waiting and says so", async () => {
		// Idle sleep at minute 55: 146 s budget, a minute per poll.
		const { agent, methods, run } = setup({
			clock: at(55, 4),
			create: "creating",
		});
		expect(await run()).toBe("skipped_time");
		expect(methods()).toContain("backup.create");
		// No agent call may wait longer than the budget.
		for (const call of agent.calls) {
			expect(call.timeoutMs).toBeLessThanOrEqual(146_000);
		}
		expect(agent.activity).toHaveLength(1);
		expect(agent.activity[0]).toMatchObject({
			metadata: { reason: "time" },
			type: SLEEP_BACKUP_SKIPPED_TYPE,
		});
		expect(agent.lines.at(-1)).toBe(
			"Backup before sleep did not finish in time; going to sleep anyway."
		);
	});

	test("no time left: skipped for time without calling the agent", async () => {
		const { agent, methods, run } = setup({ clock: at(58) });
		expect(await run()).toBe("skipped_time");
		expect(methods()).toEqual([]);
		expect(agent.activity[0]?.message).toBe(
			"No backup before sleep: there was not enough time left before the next billed hour"
		);
	});

	test("skipped when nothing changed since the last automatic backup", async () => {
		const { agent, bus, methods, run } = setup({
			backups: [auto("a1", at(-100))],
			changed: false,
		});
		expect(await run()).toBe("fresh");
		expect(methods()).toEqual(["backup.list"]);
		expect(agent.activity).toEqual([]);

		// Players online right now always count as a change.
		bus.setPlayers(SERVER_ID, {
			online: 1,
			supported: true,
		} as Parameters<ServerBus["setPlayers"]>[1]);
		expect(await run()).toBe("made");
	});

	test("switch off: nothing happens", async () => {
		const { agent, methods, run } = setup();
		expect(await run({ autoBackupOnSleep: false })).toBe("disabled");
		expect(methods()).toEqual([]);
		expect(agent.activity).toEqual([]);
		// Absent (older servers) means on.
		expect(await run({ autoBackupOnSleep: undefined })).toBe("made");
	});

	test("agent offline or too old: skipped", async () => {
		const offline = setup({ connected: false });
		expect(await offline.run()).toBe("offline");
		expect(offline.methods()).toEqual([]);

		const old = setup({ features: new Set() });
		expect(await old.run()).toBe("unsupported");
		expect(old.methods()).toEqual([]);
	});

	test("disk too full: skipped for space", async () => {
		const full = setup({
			stats: { diskTotalBytes: 100 * GIB, diskUsedBytes: 95 * GIB },
		});
		expect(await full.run()).toBe("skipped_space");
		expect(full.methods()).not.toContain("backup.create");
		expect(full.agent.activity[0]).toMatchObject({
			message: "No backup before sleep: there is not enough free disk space",
			metadata: { reason: "space" },
			type: SLEEP_BACKUP_SKIPPED_TYPE,
		});

		const refused = setup({ create: "too_large" });
		expect(await refused.run()).toBe("skipped_space");
	});

	test("every slot used by the owner: skipped, nothing deleted", async () => {
		const backups = Array.from({ length: 19 }, (_, i) =>
			backup({ createdAt: at(-i), id: `m${i}` })
		);
		const { agent, methods, run } = setup({ backups });
		expect(await run()).toBe("skipped_space");
		expect(methods()).not.toContain("backup.delete");
		expect(agent.activity[0]?.message).toBe(
			"No backup before sleep: all backup slots are in use"
		);
	});

	test("a failed backup never throws", async () => {
		const { agent, run } = setup({ create: "failed" });
		expect(await run()).toBe("failed");
		expect(agent.activity).toEqual([]);
	});
});

describe("v8: worker hook", () => {
	function worker(sleepBackup: ProvisionerDeps["sleepBackup"]) {
		const order: string[] = [];
		const hub = {
			call: (_id: string, method: string) => {
				order.push(method);
				return Promise.resolve({
					durationMs: 1,
					stoppedGame: true,
					synced: true,
					unmounted: true,
				});
			},
			hasFeature: () => true,
			isConnected: () => true,
		};
		const instance = new ProvisionerWorker({
			hub,
			sleepBackup,
		} as unknown as ProvisionerDeps);
		const before = (
			instance as unknown as {
				beforeVmDeletion: (
					job: Partial<ProvisionJobDoc>,
					jobLog: Pick<JobLog, "line">,
					signal: AbortSignal,
					server?: SleepBackupServer
				) => Promise<PrepareShutdownOutcome | null>;
			}
		).beforeVmDeletion.bind(instance);
		const lines: string[] = [];
		const server: SleepBackupServer = {
			_id: { toString: () => SERVER_ID },
			vmCreatedAt: VM_CREATED_AT,
		};
		const runJob = (job: Partial<ProvisionJobDoc>) =>
			before(
				{ serverId: SERVER_ID as never, ...job },
				{ line: (text: string) => lines.push(text) },
				new AbortController().signal,
				server
			);
		return { lines, order, runJob };
	}

	test("the backup runs before the shutdown of a sleep", async () => {
		const { order, runJob } = worker({
			run: () => {
				order.push("backup");
				return Promise.resolve("made");
			},
		});
		await runJob({ action: "hibernate" });
		expect(order).toEqual(["backup", "host.prepareShutdown"]);
	});

	test("idle sleep too", async () => {
		const { order, runJob } = worker({
			run: () => {
				order.push("backup");
				return Promise.resolve("made");
			},
		});
		await runJob({
			action: "hibernate",
			context: { reason: "idle_hibernate" } as never,
		});
		expect(order).toEqual(["backup", "host.prepareShutdown"]);
	});

	test("no backup for a plan change, a destroy or a redeploy", async () => {
		for (const job of [
			{ action: "hibernate", context: { reason: PLAN_CHANGE_REASON } },
			{ action: "destroy" },
			{ action: "redeploy" },
		] as Partial<ProvisionJobDoc>[]) {
			const { order, runJob } = worker({
				run: () => {
					order.push("backup");
					return Promise.resolve("made");
				},
			});
			await runJob(job);
			expect(order).not.toContain("backup");
		}
	});

	test("a throwing backup still goes to sleep", async () => {
		const { lines, order, runJob } = worker({
			run: () => Promise.reject(new Error("boom")),
		});
		await runJob({ action: "hibernate" });
		expect(order).toEqual(["host.prepareShutdown"]);
		expect(lines[0]).toBe("Backup before sleep failed (boom); going to sleep.");
	});

	test("without the service nothing changes", async () => {
		const { order, runJob } = worker(null);
		await runJob({ action: "hibernate" });
		expect(order).toEqual(["host.prepareShutdown"]);
	});
});
