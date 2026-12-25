import { describe, expect, test } from "bun:test";
import type { Backup, Stats } from "@alchemy/shared/protocol";

import { newFlexLedger } from "../src/flex/ledger";
import { IDLE_HIBERNATE_REASON } from "../src/provisioner/queue";
import { ServerBus } from "../src/realtime/bus";
import type { ActivityInput } from "../src/services/activity";
import {
	type BackUpBeforeSleepDeps,
	backUpBeforeSleep,
	IDLE_SLEEP_CANCELED_TYPE,
	type IdleSleepDeps,
	idleSleepDue,
} from "../src/services/idle-sleep";
import type { SleepBackupServer } from "../src/services/sleep-backup";
import { sleepBackupBudgetMs } from "../src/services/sleep-backup-plan";
import {
	at,
	auto,
	backup,
	GIB,
	MIB,
	VM_CREATED_AT,
} from "./sleep-backup-fixtures";

/**
 * #124: when an idle server falls asleep by itself (services/idle-sleep.ts):
 * early enough for its backup, in the hour that is billed anyway, and not
 * while somebody plays. No MongoDB.
 */

const SERVER_ID = "507f1f77bcf86cd799439011";
const IDLE_MINUTES = 10;
/** The backup measured for #124. */
const LARGE = 10_915 * MIB;

const stats = (fields: Partial<Stats> = {}): Stats => ({
	cpuPercent: 1,
	diskTotalBytes: 100 * GIB,
	diskUsedBytes: 2 * GIB,
	memoryBytes: GIB,
	memoryLimitBytes: 4 * GIB,
	netRxBytes: 0,
	netTxBytes: 0,
	players: { max: 24, online: 0 },
	timestamp: at(40),
	uptimeSeconds: 60,
	...fields,
});

type SleepJob = Parameters<typeof backUpBeforeSleep>[1];

interface World {
	backups: Backup[];
	changed: boolean;
	connected: boolean;
	features: string[];
	/** `backup.list` fails. */
	listFails: boolean;
	stats: Stats | null;
}

function setup(fields: Partial<World> = {}) {
	const world: World = {
		backups: [backup({ sizeBytes: LARGE })],
		changed: true,
		connected: true,
		features: ["disk-events"],
		listFails: false,
		stats: stats(),
		...fields,
	};
	const bus = new ServerBus();
	if (world.stats) {
		bus.setStats(SERVER_ID, world.stats);
	}
	const calls: string[] = [];
	const deps: IdleSleepDeps = {
		bus,
		changedSince: () => Promise.resolve(world.changed),
		hub: {
			call: (_id: string, method: string) => {
				calls.push(method);
				return world.listFails
					? Promise.reject(new Error("agent is busy"))
					: Promise.resolve({ backups: world.backups });
			},
			hasFeature: (_id: string, feature: string) =>
				world.features.includes(feature),
			isConnected: () => world.connected,
		} as unknown as IdleSleepDeps["hub"],
	};
	/** Asks at `now` for a server that has been idle since `idleSince`. */
	const due = (
		now: number,
		server: Partial<SleepBackupServer> = {},
		idleSince = at(10)
	) =>
		idleSleepDue(
			deps,
			{
				_id: { toString: () => SERVER_ID },
				vmCreatedAt: VM_CREATED_AT,
				...server,
			},
			(now - idleSince) / 1000,
			IDLE_MINUTES,
			now
		);
	return { calls, due };
}

describe("#124: an idle server sleeps early enough for its backup", () => {
	test("a small server keeps minute 55", async () => {
		const { due } = setup({ backups: [backup({ sizeBytes: GIB })] });
		expect(await due(at(48))).toBe(false);
		expect(await due(at(54, 59))).toBe(false);
		expect(await due(at(55))).toBe(true);
	});

	test("a large server sleeps 12 min 30 s before the hour ends", async () => {
		const { calls, due } = setup();
		expect(await due(at(47, 29))).toBe(false);
		// Too early for any backup: the agent is not asked.
		expect(calls).toEqual([]);
		expect(await due(at(47, 30))).toBe(true);
		expect(calls).toEqual(["backup.list"]);
		// The next hour as well.
		expect(await due(at(107, 29), {}, at(50))).toBe(false);
		expect(await due(at(107, 30), {}, at(50))).toBe(true);
	});

	test("the measured backup fits, also with a report a minute late", () => {
		const measuredMs = 8 * 60_000;
		expect(sleepBackupBudgetMs(VM_CREATED_AT, at(48, 30))).toBeGreaterThan(
			measuredMs
		);
	});

	test("a backup in between sleeps only as early as it needs", async () => {
		// 4 GiB: 7 min 46 s before the hour ends.
		const { due } = setup({ backups: [backup({ sizeBytes: 4 * GIB })] });
		expect(await due(at(52, 13))).toBe(false);
		expect(await due(at(52, 14))).toBe(true);
	});

	test("never before the idle time is over, and no later than before", async () => {
		const { due } = setup();
		// Idle since minute 40: the 10 minutes are over at minute 50.
		expect(await due(at(50), {}, at(40))).toBe(true);
		// Idle since minute 46: over at minute 56, so in the next hour.
		expect(await due(at(56), {}, at(46))).toBe(false);
		expect(await due(at(107, 29), {}, at(46))).toBe(false);
		expect(await due(at(107, 30), {}, at(46))).toBe(true);
	});

	test("no earlier backup: the size on the disk decides", async () => {
		const large = setup({
			backups: [],
			stats: stats({ diskUsedBytes: 12 * GIB }),
		});
		expect(await large.due(at(47, 30))).toBe(true);

		const small = setup({
			backups: [backup({ sizeBytes: 0, status: "failed" })],
			stats: stats({ diskUsedBytes: GIB }),
		});
		expect(await small.due(at(48))).toBe(false);
		expect(await small.due(at(55))).toBe(true);

		const unknown = setup({ backups: [], stats: null });
		expect(await unknown.due(at(48))).toBe(false);
		expect(await unknown.due(at(55))).toBe(true);
	});

	test("no backup will be made: minute 55", async () => {
		const off = setup();
		expect(await off.due(at(48), { autoBackupOnSleep: false })).toBe(false);
		expect(off.calls).toEqual([]);
		expect(await off.due(at(55), { autoBackupOnSleep: false })).toBe(true);

		const unchanged = setup({
			backups: [{ ...auto("a", at(-90)), sizeBytes: LARGE }],
			changed: false,
		});
		expect(await unchanged.due(at(48))).toBe(false);

		const full = setup({ stats: stats({ diskUsedBytes: 99 * GIB }) });
		expect(await full.due(at(48))).toBe(false);

		const old = setup({ features: [] });
		expect(await old.due(at(48))).toBe(false);
		expect(old.calls).toEqual([]);
	});

	test("an agent that does not answer: minute 55", async () => {
		const { due } = setup({ listFails: true });
		expect(await due(at(48))).toBe(false);
		expect(await due(at(55))).toBe(true);
	});

	test("Flex: by its paid hours, not by its VM's", async () => {
		const { due } = setup();
		// The paid hour ends 20 minutes after the VM's.
		const billing = {
			flex: {
				...newFlexLedger("flex-8-eu", VM_CREATED_AT),
				paidUntil: new Date(at(80)),
			},
		};
		expect(await due(at(55), { billing })).toBe(false);
		expect(await due(at(67, 29), { billing })).toBe(false);
		expect(await due(at(67, 30), { billing })).toBe(true);
	});
});

describe("#124: somebody joins during the backup before sleep", () => {
	function rig(online: number, fields: Partial<BackUpBeforeSleepDeps> = {}) {
		const bus = new ServerBus();
		const activity: ActivityInput[] = [];
		const lines: string[] = [];
		const updates: unknown[][] = [];
		const deps: BackUpBeforeSleepDeps = {
			bus,
			hub: { isConnected: () => true },
			logActivity: (entry) => {
				activity.push(entry);
				return Promise.resolve();
			},
			sleepBackup: {
				run: () => {
					// They join while the backup is being written.
					bus.setStats(SERVER_ID, stats({ players: { max: 24, online } }));
					return Promise.resolve("made" as const);
				},
			},
			store: {
				update: (...args: unknown[]) => {
					updates.push(args);
					return Promise.resolve({});
				},
			} as unknown as BackUpBeforeSleepDeps["store"],
			...fields,
		};
		const run = (reason: string | null, signal = AbortSignal.any([])) =>
			backUpBeforeSleep(
				deps,
				{ context: reason ? { reason } : null } as SleepJob,
				{ _id: { toString: () => SERVER_ID }, vmCreatedAt: VM_CREATED_AT },
				{ line: (text) => lines.push(text) },
				signal
			);
		return { activity, lines, run, updates };
	}

	test("an idle sleep is called off", async () => {
		const { activity, lines, run, updates } = rig(1);
		expect(await run(IDLE_HIBERNATE_REASON)).toBe(true);
		expect(updates).toEqual([
			[
				SERVER_ID,
				{
					$set: {
						agentTokenHashNext: null,
						desiredState: "running",
						status: "active",
						statusMessage: null,
					},
				},
				{ desiredState: "hibernated", suspendedAt: null },
			],
		]);
		expect(lines).toEqual([
			"Somebody joined during the backup: the server stays awake.",
		]);
		expect(activity[0]?.type).toBe(IDLE_SLEEP_CANCELED_TYPE);
	});

	test("it goes on when nobody joined, or when a person asked for it", async () => {
		const empty = rig(0);
		expect(await empty.run(IDLE_HIBERNATE_REASON)).toBe(false);
		const manual = rig(3);
		expect(await manual.run(null)).toBe(false);
		expect([...empty.updates, ...manual.updates]).toEqual([]);
	});

	test("a server suspended or deleted meanwhile still goes down", async () => {
		const { activity, run } = rig(1, {
			store: {
				update: () => Promise.resolve(null),
			},
		});
		expect(await run(IDLE_HIBERNATE_REASON)).toBe(false);
		expect(activity).toEqual([]);
	});

	test("an interrupted job is left to its next attempt", async () => {
		const { run, updates } = rig(1);
		expect(await run(IDLE_HIBERNATE_REASON, AbortSignal.abort())).toBe(false);
		expect(updates).toEqual([]);
	});
});
