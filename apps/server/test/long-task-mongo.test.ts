import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerTask } from "@alchemy/db/models/server-task.model";
import type { LongTask, LongTaskStarted } from "@alchemy/shared/long-tasks";
import { Hono } from "hono";

import {
	clientCapabilitiesFrom,
	runWithClientCapabilities,
} from "../src/lib/client-capabilities";
import { ApiHttpError } from "../src/lib/errors";
import { beginTask, longTask } from "../src/lib/long-task";
import { INTERRUPTED_TEXT, workKey } from "../src/services/server-tasks";
import type { AppEnv } from "../src/types";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

/**
 * #150: work that takes minutes answers a client that can follow it within
 * seconds, goes on without its request, and tells how it ended.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerTask],
});

const ANSWER_MS = 100;
const EXTRACT = { destination: "", path: "world.zip" };

describe("long tasks", () => {
	/** A server, and one route whose work ends when the test says so. */
	async function world() {
		const { deps, request } = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id);
		const id = server._id.toString();
		const work = Promise.withResolvers<{ ok: true }>();
		const app = new Hono<AppEnv>().post(
			"/:id/work",
			longTask(async (c) => {
				await beginTask(c, {
					key: workKey(id, "extract", EXTRACT.path, EXTRACT.destination),
					serverId: id,
					title: "Extracting world.zip",
					userId: owner.id,
				});
				return c.json(await work.promise);
			}, ANSWER_MS)
		);
		const send = (capabilities: string) =>
			runWithClientCapabilities(
				clientCapabilitiesFrom(capabilities),
				async () => await app.request(`/${id}/work`, { method: "POST" })
			);
		const read = async (user = owner, taskId?: string) => {
			const response = await request(
				user,
				"GET",
				`/api/servers/${id}/tasks${taskId ? `?task=${taskId}` : ""}`
			);
			expect(response.status).toBe(200);
			return ((await response.json()) as { tasks: LongTask[] }).tasks;
		};
		return { deps, id, owner, read, request, send, work };
	}

	async function follow(response: Response) {
		expect(response.status).toBe(202);
		return ((await response.json()) as LongTaskStarted).longTask.id;
	}

	itMongo("answers 202, goes on, and keeps the answer", async () => {
		const w = await world();
		const taskId = await follow(await w.send("long-tasks"));
		expect(await w.read()).toMatchObject([
			{ id: taskId, status: "running", title: "Extracting world.zip" },
		]);

		w.work.resolve({ ok: true });
		await waitFor(async () => (await w.read())[0]?.status === "done", {
			message: "the end of the work",
		});
		const [task] = await w.read(w.owner, taskId);
		expect(task?.answer).toEqual({ body: '{"ok":true}', status: 200 });
		// The list alone never holds an answer.
		expect((await w.read())[0]).not.toHaveProperty("answer");
		expect(await ActivityLog.countDocuments({ type: "task.failed" })).toBe(0);
	});

	itMongo("the same work is refused while it runs", async () => {
		const w = await world();
		const agent = new FakeAgent(w.deps.hub, w.id, {
			handlers: { "fs.extract": () => ({ ok: true }) },
		});
		await agent.connect();
		const extract = () =>
			w.request(w.owner, "POST", `/api/servers/${w.id}/files/extract`, EXTRACT);

		await follow(await w.send("long-tasks"));
		const second = await extract();
		expect(second.status).toBe(409);
		expect(await second.json()).toMatchObject({
			error: { code: "task_running" },
		});

		w.work.resolve({ ok: true });
		await waitFor(async () => (await w.read())[0]?.status === "done", {
			message: "the end of the work",
		});
		expect((await extract()).status).toBe(200);
		// Quick work leaves nothing to follow.
		expect(await ServerTask.countDocuments()).toBe(1);
	});

	itMongo("a late failure keeps its reason and is noted once", async () => {
		const w = await world();
		const taskId = await follow(await w.send("long-tasks"));
		w.work.reject(new ApiHttpError(409, "disk_full", "The disk is full"));
		await waitFor(() => ActivityLog.findOne({ type: "task.failed" }).lean(), {
			message: "the failure in the activity log",
		});
		const [task] = await w.read(w.owner, taskId);
		expect(task).toMatchObject({
			answer: { status: 409 },
			error: "The disk is full",
			status: "failed",
		});
		expect(JSON.parse(task?.answer?.body ?? "")).toMatchObject({
			error: { code: "disk_full" },
		});
		expect(await ActivityLog.countDocuments({ type: "task.failed" })).toBe(1);
	});

	itMongo("an older client waits for the result itself", async () => {
		const w = await world();
		const answer = w.send("plans-v5");
		const longAgo = () => new Date(Date.now() - ANSWER_MS * 3);
		await waitFor(
			() =>
				ServerTask.exists({
					startedAt: { $lt: longAgo() },
					status: "running",
				}),
			{ message: "work that runs past the answer limit" }
		);
		w.work.resolve({ ok: true });
		const response = await answer;
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
		expect(await ServerTask.countDocuments()).toBe(0);
	});

	itMongo("work of an API that restarted ends as failed", async () => {
		const w = await world();
		const old = new Date(Date.now() - 10 * 60_000);
		await ServerTask.create({
			expiresAt: new Date(Date.now() + 60_000),
			heartbeatAt: old,
			key: workKey(w.id, "extract", EXTRACT.path, EXTRACT.destination),
			serverId: w.id,
			startedAt: old,
			title: "Extracting world.zip",
			userId: w.owner.id,
		});
		expect(await w.read()).toMatchObject([
			{ error: INTERRUPTED_TEXT, status: "failed" },
		]);
	});

	itMongo("a task id that cannot be one is refused", async () => {
		const w = await world();
		const response = await w.request(
			w.owner,
			"GET",
			`/api/servers/${w.id}/tasks?task=nope`
		);
		expect(response.status).toBe(400);
	});
});
