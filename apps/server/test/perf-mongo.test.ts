import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
} from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ProvisionerSlot } from "@alchemy/db/models/provisioner-slot.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { API_KEY_HEADER } from "@alchemy/shared/api-keys";
import mongoose from "mongoose";

import type {
	DriverContext,
	DriverResult,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import { JobQueue } from "../src/provisioner/queue";
import {
	PROVISIONER_POLL_INTERVAL_MS,
	ProvisionerWorker,
} from "../src/provisioner/worker";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import type { TunnelHub } from "../src/tunnel/hub";
import {
	createGameServer,
	createTestApp,
	createUser,
	TEST_SESSION_HEADER,
} from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

/** perf-api against MongoDB: session lookups per request, instant job pickup, wake order. */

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
			ServerMember.deleteMany({}),
			ActivityLog.deleteMany({}),
			ProvisionJob.deleteMany({}),
			ProvisionerSlot.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

/** Count the fake Better Auth lookups of a test app (each one reads MongoDB in production). */
function countLookups(app: ReturnType<typeof createTestApp>): {
	query?: { disableCookieCache?: boolean };
}[] {
	const api = app.deps.auth.api as unknown as {
		getSession: (input: {
			query?: { disableCookieCache?: boolean };
		}) => Promise<unknown>;
	};
	const original = api.getSession.bind(api);
	const calls: { query?: { disableCookieCache?: boolean } }[] = [];
	api.getSession = (input) => {
		calls.push(input);
		return original(input);
	};
	return calls;
}

describe("one session lookup per request", () => {
	itMongo("a panel read asks Better Auth once (was twice)", async () => {
		const app = createTestApp();
		const calls = countLookups(app);
		const owner = await createUser("owner");
		await createGameServer(owner.id);
		const listed = await app.request(owner, "GET", "/api/servers");
		expect(listed.status).toBe(200);
		expect(calls).toHaveLength(1);
	});

	itMongo(
		"a fresh-session route reads once, fresh, and the route reuses it (was three)",
		async () => {
			const app = createTestApp();
			const calls = countLookups(app);
			const owner = await createUser("owner");
			const sessions = await app.request(
				owner,
				"GET",
				"/api/account/sessions",
				undefined,
				{ [TEST_SESSION_HEADER]: "session-1" }
			);
			expect(sessions.status).toBe(200);
			expect(calls).toHaveLength(1);
			expect(calls[0]?.query?.disableCookieCache).toBe(true);
		}
	);

	itMongo("an API key request never asks for a session", async () => {
		const app = createTestApp();
		const calls = countLookups(app);
		const refused = await app.request(null, "GET", "/api/servers", undefined, {
			[API_KEY_HEADER]: "agc_unknown-key",
		});
		expect(refused.status).toBe(401);
		expect(calls).toHaveLength(0);
	});
});

/** A driver whose runs wait until the test lets each one finish. */
function gatedDriver() {
	const runs: { action: string; finish: () => void; serverId: string }[] = [];
	const driver: ProvisionDriver = {
		name: "local",
		run: (ctx: DriverContext) =>
			new Promise<DriverResult>((resolve) => {
				runs.push({
					action: ctx.action,
					finish: () => resolve({}),
					serverId: ctx.server._id.toString(),
				});
			}),
	};
	return { driver, runs };
}

const NEVER_MS = 2_147_483_647;

/**
 * Start a worker whose 2 s poll never fires (its interval is replaced by
 * an inert one), so every claim the test sees came from a wake.
 */
async function startWithoutPoll(worker: ProvisionerWorker): Promise<void> {
	const realSetInterval = globalThis.setInterval;
	globalThis.setInterval = ((
		handler: (...args: unknown[]) => void,
		ms?: number,
		...args: unknown[]
	) =>
		ms === PROVISIONER_POLL_INTERVAL_MS
			? realSetInterval(() => undefined, NEVER_MS)
			: realSetInterval(handler, ms, ...args)) as unknown as typeof setInterval;
	try {
		await worker.start();
	} finally {
		globalThis.setInterval = realSetInterval;
	}
	await waitFor(() => worker.lastTickAt, { message: "the first tick" });
}

function makeWorker(queue: JobQueue, driver: ProvisionDriver) {
	const bus = new ServerBus();
	const hub = {
		call: () => Promise.reject(new Error("agent offline")),
		disconnect: () => undefined,
		isConnected: () => false,
		waitForConnection: () => Promise.resolve(true),
	} as unknown as TunnelHub;
	return new ProvisionerWorker({
		bus,
		driver,
		hub,
		queue,
		store: new ServerStore(bus, { dnsZone: null }),
	});
}

describe("jobs start without waiting for the poll", () => {
	let running: { finishAll: () => void; worker: ProvisionerWorker } | null =
		null;

	afterEach(async () => {
		if (running) {
			running.finishAll();
			await running.worker.stop();
			running = null;
		}
	});

	itMongo("a created server's deploy job starts at once", async () => {
		const app = createTestApp();
		const { driver, runs } = gatedDriver();
		const worker = makeWorker(app.deps.queue, driver);
		running = {
			finishAll: () => {
				for (const run of runs) {
					run.finish();
				}
			},
			worker,
		};
		await startWithoutPoll(worker);
		const owner = await createUser("owner");
		const created = await app.request(owner, "POST", "/api/servers", {
			acceptEula: true,
			gameId: "minecraft-java",
			location: "hel1",
			name: "Castle",
			planId: "ember",
		});
		expect(created.status).toBe(201);
		const { server } = (await created.json()) as { server: { id: string } };
		await waitFor(() => runs.length === 1, { message: "the deploy run" });
		expect(runs[0]).toMatchObject({ action: "deploy", serverId: server.id });
		// The create's activity is written before the job's own entries (ObjectIds made
		// in one process grow in creation order).
		const feed = await ActivityLog.find({
			serverId: new mongoose.Types.ObjectId(server.id),
		})
			.sort({ _id: 1 })
			.lean();
		expect(feed[0]?.type).toBe("server.created");
	});

	itMongo(
		"the next job of a server starts as soon as the running one ends",
		async () => {
			const queue = new JobQueue();
			const { driver, runs } = gatedDriver();
			const worker = makeWorker(queue, driver);
			running = {
				finishAll: () => {
					for (const run of runs) {
						run.finish();
					}
				},
				worker,
			};
			await startWithoutPoll(worker);
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id, { status: "queued" });
			const serverId = server._id.toString();
			await queue.enqueue(serverId, "deploy");
			await waitFor(() => runs.length === 1, { message: "the first run" });
			await queue.enqueue(serverId, "deploy");
			// One job per server at a time: the second waits for the first.
			expect(await queue.hasQueuedJob(serverId)).toBe(true);
			runs[0]?.finish();
			await waitFor(() => runs.length === 2, { message: "the second run" });
			expect(runs[1]).toMatchObject({ action: "deploy", serverId });
		}
	);

	itMongo(
		"only jobs that may run now wake the worker, and only while subscribed",
		async () => {
			const queue = new JobQueue();
			let wakes = 0;
			const unsubscribe = queue.onQueued(() => {
				wakes += 1;
			});
			const owner = await createUser("owner");
			const [first, second, third] = await Promise.all([
				createGameServer(owner.id),
				createGameServer(owner.id),
				createGameServer(owner.id),
			]);
			await queue.enqueue(first._id.toString(), "deploy");
			expect(wakes).toBe(1);
			// Merged into the queued deploy: no new job, no wake.
			await queue.enqueue(first._id.toString(), "deploy");
			expect(wakes).toBe(1);
			await queue.enqueue(second._id.toString(), "wake", {
				runAfter: new Date(Date.now() + 60 * 60_000),
			});
			expect(wakes).toBe(1);
			unsubscribe();
			await queue.enqueue(third._id.toString(), "deploy");
			expect(wakes).toBe(1);
			expect(await ProvisionJob.countDocuments({ status: "queued" })).toBe(3);
		}
	);

	itMongo("a listener that throws never fails the enqueue", async () => {
		const queue = new JobQueue();
		queue.onQueued(() => {
			throw new Error("listener broke");
		});
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const job = await queue.enqueue(server._id.toString(), "deploy");
		expect(job.status).toBe("queued");
	});
});

describe("wake and sleep replace queued jobs in one step", () => {
	itMongo(
		"a wake cancels the queued sleep, records its activity, then queues itself",
		async () => {
			const app = createTestApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id, {
				desiredState: "hibernated",
				status: "hibernated",
			});
			const serverId = server._id.toString();
			const stale = await app.deps.queue.enqueue(serverId, "hibernate");
			const woken = await app.request(
				owner,
				"POST",
				`/api/servers/${serverId}/wake`
			);
			expect(woken.status).toBe(200);
			const jobs = await ProvisionJob.find({ serverId: server._id }).lean();
			expect(jobs.find((job) => job._id.equals(stale._id))?.status).toBe(
				"canceled"
			);
			const wake = jobs.find((job) => job.action === "wake");
			expect(wake?.status).toBe("queued");
			const fresh = await GameServer.findById(serverId).lean();
			expect(fresh?.desiredState).toBe("running");
			expect(fresh?.statusMessage).toBe("Wake queued");
			const activity = await ActivityLog.findOne({
				serverId: server._id,
				type: "server.wake",
			}).lean();
			expect(activity).not.toBeNull();
			expect(activity?.createdAt.getTime()).toBeLessThanOrEqual(
				wake?.createdAt.getTime() ?? 0
			);
		}
	);

	itMongo(
		"a sleep cancels the queued wake and queues itself (the new job is not canceled)",
		async () => {
			const app = createTestApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id);
			const serverId = server._id.toString();
			const stale = await app.deps.queue.enqueue(serverId, "redeploy");
			const asleep = await app.request(
				owner,
				"POST",
				`/api/servers/${serverId}/hibernate`
			);
			expect(asleep.status).toBe(200);
			const jobs = await ProvisionJob.find({ serverId: server._id }).lean();
			expect(jobs.find((job) => job._id.equals(stale._id))?.status).toBe(
				"canceled"
			);
			expect(
				jobs.filter(
					(job) => job.action === "hibernate" && job.status === "queued"
				)
			).toHaveLength(1);
			const fresh = await GameServer.findById(serverId).lean();
			expect(fresh?.desiredState).toBe("hibernated");
		}
	);
});
