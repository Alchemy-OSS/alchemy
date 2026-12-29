import { beforeEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PendingRevoke } from "@alchemy/db/models/pending-revoke.model";
import { PlatformLock } from "@alchemy/db/models/platform-lock.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { WebhookEvent } from "@alchemy/db/models/webhook-event.model";
import { Hono } from "hono";

import {
	drainPendingRevokes,
	MAX_REVOKE_ATTEMPTS,
	revokeLater,
} from "../src/billing/revoke-outbox";
import { ApiHttpError } from "../src/lib/errors";
import {
	tryWithLease,
	withServerActionLock,
} from "../src/lib/server-action-lock";
import { webhookOnce } from "../src/lib/webhook-once";
import { queueWake } from "../src/services/power";
import { endServerTrial } from "../src/services/trial-accounts";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	billedApp,
	paid,
	polarState,
	resetPolar,
} from "./helpers/unpaid-plan-world";

/**
 * #64: double submits and parallel requests apply once. Every Polar call
 * here is a fake; nothing is charged.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [
		ActivityLog,
		GameServer,
		PendingRevoke,
		PlatformLock,
		ProvisionJob,
		WebhookEvent,
	],
});

beforeEach(resetPolar);

const CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	location: "hel1",
	name: "Castle",
	planId: "ember",
} as const;

const statusOf = (error: unknown) =>
	error instanceof ApiHttpError ? error.status : 0;

describe("server create (Idempotency-Key)", () => {
	itMongo("a double submit with one key makes one server", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const headers = { "Idempotency-Key": "create-key-0001" };
		const answers = await Promise.all([
			t.request(owner, "POST", "/api/servers", CREATE, headers),
			t.request(owner, "POST", "/api/servers", CREATE, headers),
		]);
		const bodies = (await Promise.all(answers.map((r) => r.json()))) as {
			server: { id: string };
		}[];
		expect(answers.map((r) => r.status).sort()).toEqual([200, 201]);
		expect(bodies[0]?.server.id).toBe(bodies[1]?.server.id ?? "");
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(1);
		const deploys = await ProvisionJob.countDocuments({ action: "deploy" });
		expect(deploys).toBe(1);

		// A retry after the first answered gets the same server again.
		const again = await t.request(
			owner,
			"POST",
			"/api/servers",
			CREATE,
			headers
		);
		expect(again.status).toBe(200);
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(1);
	});

	itMongo("a key stands for one request (#89)", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const create = (body: Record<string, unknown>) =>
			t.request(owner, "POST", "/api/servers", body, {
				"Idempotency-Key": "create-key-0002",
			});
		expect((await create(CREATE)).status).toBe(201);

		const other = await create({ ...CREATE, name: "Another" });
		expect(other.status).toBe(409);
		expect(await other.text()).toContain("idempotency_conflict");

		// The order of the fields does not matter.
		const reversed = Object.fromEntries(Object.entries(CREATE).reverse());
		expect((await create(reversed)).status).toBe(200);
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(1);

		// A server from before the request was remembered answers its key.
		await GameServer.updateMany({}, { $unset: { idempotencyHash: "" } });
		expect((await create({ ...CREATE, name: "Another" })).status).toBe(200);
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(1);
	});

	itMongo("parallel creates never pass the server limit", async () => {
		const t = createTestApp({ config: { maxServersPerUser: 1 } });
		const owner = await createUser("owner");
		const answers = await Promise.all(
			[1, 2, 3, 4].map((n) =>
				t.request(owner, "POST", "/api/servers", CREATE, {
					"Idempotency-Key": `limit-key-000${n}`,
				})
			)
		);
		expect(answers.filter((r) => r.status === 201)).toHaveLength(1);
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(1);
	});

	itMongo("refuses a malformed key", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const answer = await t.request(owner, "POST", "/api/servers", CREATE, {
			"Idempotency-Key": "x",
		});
		expect(answer.status).toBe(400);
		expect(await GameServer.countDocuments({})).toBe(0);
	});
});

describe("job queue", () => {
	itMongo("parallel enqueues of one action make one job", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const jobs = await Promise.all(
			[1, 2, 3, 4, 5].map(() => t.deps.queue.enqueue(id, "deploy"))
		);
		expect(new Set(jobs.map((job) => job._id.toString())).size).toBe(1);
		expect(await ProvisionJob.countDocuments({ serverId: id })).toBe(1);
	});

	itMongo("a wake racing a delete keeps the destroy job", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			desiredState: "hibernated",
			status: "hibernated",
		});
		const id = server._id.toString();
		// The delete lands after the wake read the server.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { desiredState: "deleted", status: "deleting" } }
		).exec();
		await t.deps.queue.enqueue(id, "destroy");
		const wake = await queueWake(t.deps, server, owner.id).catch(
			(error: unknown) => error
		);
		expect(statusOf(wake)).toBe(409);
		const jobs = await ProvisionJob.find({ serverId: id }).lean().exec();
		expect(jobs.map((job) => [job.action, job.status])).toEqual([
			["destroy", "queued"],
		]);
		const after = await GameServer.findById(id).lean().exec();
		expect(after?.desiredState).toBe("deleted");
	});

	itMongo("a fresh lock of a live same-host process is kept", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const job = await t.deps.queue.enqueue(server._id.toString(), "deploy");
		const now = Date.now();
		const lockAt = async (ago: number, attempts = 1) => {
			await ProvisionJob.updateOne(
				{ _id: job._id },
				{
					$set: {
						attempts,
						lockedAt: new Date(now - ago),
						lockedBy: "host-a:2",
						status: "running",
					},
				}
			).exec();
		};
		const statusNow = async () =>
			(await ProvisionJob.findById(job._id).lean().exec())?.status;

		await lockAt(10_000);
		expect(
			await t.deps.queue.recoverStale("host-a:", "host-a:1", 3_600_000)
		).toBe(0);
		expect(await statusNow()).toBe("running");

		await lockAt(5 * 60_000);
		expect(
			await t.deps.queue.recoverStale("host-a:", "host-a:1", 3_600_000)
		).toBe(1);
		expect(await statusNow()).toBe("queued");

		// Out of attempts: failed, not run again.
		await lockAt(5 * 60_000, 99);
		await t.deps.queue.recoverStale("host-a:", "host-a:1", 3_600_000);
		expect(await statusNow()).toBe("failed");
	});
});

/**
 * Holds the winning run open until every other attempt was refused, so the
 * race is decided by the lock and not by timing.
 */
const gateAfter = (others: number) => {
	let seen = 0;
	let open: () => void = () => undefined;
	const opened = new Promise<void>((resolve) => {
		open = resolve;
	});
	const refused = () => {
		seen += 1;
		if (seen >= others) {
			open();
		}
	};
	return { opened, refused };
};

describe("server actions", () => {
	itMongo("parallel actions on one server run once", async () => {
		let runs = 0;
		let hold = Promise.resolve();
		const action = () =>
			withServerActionLock("64a0000000000000000000aa", async () => {
				runs += 1;
				await hold;
				return "done";
			});
		const gate = gateAfter(2);
		hold = gate.opened;
		const counted = () =>
			action().catch((error: unknown) => {
				gate.refused();
				throw error;
			});
		const results = await Promise.allSettled([counted(), counted(), counted()]);
		expect(runs).toBe(1);
		const refused = results.filter((r) => r.status === "rejected");
		expect(refused.map((r) => statusOf(r.reason))).toEqual([409, 409]);
		// Free again once it finished.
		expect(await action()).toBe("done");
	});

	itMongo("a lease held by another holder refuses, then frees", async () => {
		let runs = 0;
		const gate = gateAfter(1);
		const run = () =>
			tryWithLease(
				"plan-change:x",
				60_000,
				async () => {
					runs += 1;
					await gate.opened;
				},
				() => {
					gate.refused();
					throw new ApiHttpError(409, "busy", "busy");
				}
			);
		const results = await Promise.allSettled([run(), run()]);
		expect(runs).toBe(1);
		expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
		expect(await PlatformLock.countDocuments({})).toBe(0);
	});

	itMongo("a trial ends once", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			trial: { active: true, endsAt: new Date(Date.now() + 86_400_000) },
		});
		const ended = await Promise.all([
			endServerTrial(t.deps.store, server),
			endServerTrial(t.deps.store, server),
		]);
		expect(ended.filter(Boolean)).toHaveLength(1);
		const logs = await ActivityLog.countDocuments({
			serverId: server._id,
			type: "trial.ended",
		});
		expect(logs).toBeLessThanOrEqual(1);
	});
});

describe("Polar webhooks", () => {
	const deliveryApp = (answer: () => number, hold = Promise.resolve()) => {
		let runs = 0;
		const app = new Hono();
		app.post("/hook", webhookOnce("test", "/hook"), async (c) => {
			runs += 1;
			await hold;
			const status = answer();
			return c.json({ ok: status < 300 }, status as 200);
		});
		const deliver = (id: string) =>
			app.request("/hook", { headers: { "webhook-id": id }, method: "POST" });
		return { deliver, runs: () => runs };
	};

	itMongo("a repeated event id runs its handlers once", async () => {
		const hook = deliveryApp(() => 200);
		const first = await hook.deliver("msg_once_1");
		const repeat = await hook.deliver("msg_once_1");
		expect([first.status, repeat.status]).toEqual([200, 200]);
		expect(await repeat.json()).toMatchObject({ duplicate: true });
		expect(hook.runs()).toBe(1);
		await hook.deliver("msg_once_2");
		expect(hook.runs()).toBe(2);
	});

	itMongo("parallel deliveries of one event run once", async () => {
		const gate = gateAfter(2);
		const hook = deliveryApp(() => 200, gate.opened);
		const counted = async () => {
			const answer = await hook.deliver("msg_par");
			if (answer.status === 409) {
				gate.refused();
			}
			return answer;
		};
		const answers = await Promise.all([counted(), counted(), counted()]);
		expect(hook.runs()).toBe(1);
		expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409]);
	});

	itMongo("a failed delivery is run again on the retry", async () => {
		let status = 400;
		const hook = deliveryApp(() => status);
		expect((await hook.deliver("msg_retry")).status).toBe(400);
		status = 200;
		expect((await hook.deliver("msg_retry")).status).toBe(200);
		expect(hook.runs()).toBe(2);
		const row = await WebhookEvent.findById("test:msg_retry").lean().exec();
		expect(row?.status).toBe("done");
	});

	itMongo("parallel past-due events suspend once", async () => {
		polarState.subscriptionStatus = "past_due";
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		const event = {
			data: { id: "sub_1", metadata: {}, status: "past_due" },
		} as never;
		const handlers = t.deps.billing.webhookHandlers();
		await Promise.all([
			handlers.onSubscriptionUpdated?.(event),
			handlers.onSubscriptionUpdated?.(event),
		]);
		const suspended = await ActivityLog.countDocuments({
			serverId: server._id,
			type: "billing.suspended",
		});
		expect(suspended).toBe(1);
		const hibernates = await ProvisionJob.countDocuments({
			action: "hibernate",
			serverId: server._id,
		});
		expect(hibernates).toBe(1);
	});

	itMongo("a late past-due event for an active plan is skipped", async () => {
		polarState.subscriptionStatus = "active";
		const t = billedApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, paid());
		await t.deps.billing.webhookHandlers().onSubscriptionUpdated?.({
			data: { id: "sub_1", metadata: {}, status: "past_due" },
		} as never);
		const after = await GameServer.findById(server._id).lean().exec();
		expect(after?.suspendedAt ?? null).toBeNull();
	});
});

describe("revoke retry queue", () => {
	const polarWith = (revoke: () => Promise<unknown>, status = "active") =>
		({
			subscriptions: {
				get: ({ id }: { id: string }) => Promise.resolve({ id, status }),
				revoke,
			},
		}) as never;

	itMongo("queues a failed revoke once and ends it on retry", async () => {
		const failure = { error: new Error("503"), serverId: null };
		await revokeLater("x", { ...failure, subscriptionId: "sub_r" });
		await revokeLater("x", { ...failure, subscriptionId: "sub_r" });
		expect(await PendingRevoke.countDocuments({})).toBe(1);

		let revokes = 0;
		const later = new Date(Date.now() + 60 * 60_000);
		const polar = polarWith(() => {
			revokes += 1;
			return Promise.resolve({});
		});
		const alert = () => Promise.resolve();
		// Two maintenance ticks at once still revoke once.
		const [a, b] = await Promise.all([
			drainPendingRevokes({ alert, polar }, later),
			drainPendingRevokes({ alert, polar }, later),
		]);
		expect([...a, ...b]).toEqual(["sub_r"]);
		expect(revokes).toBe(1);
		expect(await PendingRevoke.countDocuments({})).toBe(0);
	});

	itMongo("dead-letters and alerts once after the last attempt", async () => {
		await revokeLater("x", {
			error: new Error("503"),
			serverId: null,
			subscriptionId: "sub_dead",
		});
		const alerts: string[] = [];
		const deps = {
			alert: (event: { key: string }) => {
				alerts.push(event.key);
				return Promise.resolve();
			},
			polar: polarWith(() => Promise.reject(new Error("503"))),
		};
		let at = Date.now();
		for (let i = 0; i < MAX_REVOKE_ATTEMPTS + 2; i += 1) {
			at += 24 * 60 * 60_000;
			await drainPendingRevokes(deps, new Date(at));
		}
		const row = await PendingRevoke.findById("sub_dead").lean().exec();
		expect(row?.status).toBe("dead");
		expect(alerts).toEqual(["revoke_dead_letter:sub_dead"]);
	});
});
