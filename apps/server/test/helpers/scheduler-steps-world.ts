import { afterAll, beforeAll, beforeEach } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { Backup } from "@alchemy/shared/protocol";
import type { ScheduleStep } from "@alchemy/shared/schedules";

import { JobQueue } from "../../src/provisioner/queue";
import { ServerBus } from "../../src/realtime/bus";
import {
	type RunnableSchedule,
	type RunOutcome,
	runSteps,
	type StepDeps,
	type StepTimings,
} from "../../src/scheduler/steps";
import { ServerStore } from "../../src/services/server-store";
import { RpcError } from "../../src/tunnel/rpc";
import { mongoTest, startTestMongo, type TestMongo } from "./mongo";
import { waitFor } from "./wait";

/**
 * Harness of the scheduler step tests: a test MongoDB (servers, jobs and
 * activity cleared before each test), a StepDeps fake with a scripted agent,
 * tiny timings, and `run` that runs one schedule and collects its log.
 */

/** Starts the test MongoDB for this file; tests use the returned `itMongo`. */
export function schedulerMongoTest(): ReturnType<typeof mongoTest> {
	let mongo: TestMongo | null = null;

	beforeAll(async () => {
		mongo = await startTestMongo();
		if (mongo) {
			await createDb({ DATABASE_URL: mongo.uri });
			await syncIndexes();
		}
	}, 300_000);

	afterAll(async () => {
		if (mongo) {
			await closeDb();
			await mongo.stop();
		}
	});

	beforeEach(async () => {
		if (mongo) {
			await Promise.all([
				GameServer.deleteMany({}),
				ProvisionJob.deleteMany({}),
				ActivityLog.deleteMany({}),
			]);
		}
	});

	return mongoTest(() => mongo);
}

const TINY: StepTimings = {
	agentWaitMs: 50,
	backupWaitMs: 60,
	jobPollMs: 5,
	jobWaitMs: 2000,
};

type Handler = (params: Record<string, unknown>) => unknown;

export interface Fake {
	calls: { method: string; params: Record<string, unknown> }[];
	connected: boolean;
	deps: StepDeps;
	features: Set<string>;
	handlers: Record<string, Handler>;
	online: boolean;
}

export function fake(overrides: Partial<StepDeps> = {}): Fake {
	const bus = new ServerBus();
	const state: Fake = {
		calls: [],
		connected: true,
		deps: undefined as unknown as StepDeps,
		features: new Set(["disk-events", "players"]),
		handlers: {},
		online: true,
	};
	const hub: StepDeps["hub"] = {
		call: ((_id: string, method: string, params: Record<string, unknown>) => {
			state.calls.push({ method, params });
			if (!state.connected) {
				return Promise.reject(
					new RpcError("agent_offline", "Agent is not connected")
				);
			}
			const handler = state.handlers[method];
			try {
				return Promise.resolve(handler ? handler(params) : { ok: true });
			} catch (error) {
				return Promise.reject(error);
			}
		}) as StepDeps["hub"]["call"],
		hasFeature: (_id, feature) =>
			state.connected && state.features.has(feature),
		isConnected: () => state.connected,
		waitForConnection: () => Promise.resolve(state.online),
	};
	state.deps = {
		billing: { canRun: () => true },
		bus,
		hub,
		queue: new JobQueue(),
		store: new ServerStore(bus, { dnsZone: null }),
		...overrides,
	};
	return state;
}

export function backup(fields: Partial<Backup> = {}): Backup {
	return {
		createdAt: Date.now(),
		id: "b-new",
		name: "Nightly",
		sizeBytes: 3 * 1024 * 1024,
		status: "ready",
		...fields,
	} as Backup;
}

export async function run(
	f: Fake,
	serverId: string,
	steps: ScheduleStep[],
	options: {
		id?: string;
		onlyWhenEmpty?: boolean;
		signal?: AbortSignal;
		timings?: Partial<StepTimings>;
	} = {}
): Promise<{ lines: string[]; outcome: RunOutcome }> {
	const lines: string[] = [];
	const schedule: RunnableSchedule = {
		...(options.id ? { id: options.id } : {}),
		name: "Nightly",
		onlyWhenEmpty: options.onlyWhenEmpty ?? false,
		serverId,
		steps,
		timezone: "UTC",
	};
	const outcome = await runSteps(
		{
			deps: f.deps,
			log: (line) => lines.push(line),
			signal: options.signal ?? new AbortController().signal,
			timings: { ...TINY, ...options.timings },
		},
		schedule
	);
	return { lines, outcome };
}

/** Mark the server's newest job of `action` finished once it is queued. */
export async function finishJob(
	serverId: string,
	action: "hibernate" | "wake",
	status: "failed" | "succeeded",
	error: string | null = null
): Promise<void> {
	await waitFor(() => ProvisionJob.exists({ action, serverId }), {
		message: `${action} job`,
	});
	await ProvisionJob.updateMany(
		{ action, serverId },
		{ $set: { error, status } }
	).exec();
}
