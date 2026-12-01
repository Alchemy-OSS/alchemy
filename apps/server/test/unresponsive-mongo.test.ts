import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { UnresponsiveSettingsDto } from "@alchemy/shared/unresponsive";
import mongoose from "mongoose";

import {
	UNRESPONSIVE_ACTIVITY,
	UNRESPONSIVE_SETTING_ACTIVITY,
} from "../src/services/unresponsive";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Hung server detection against MongoDB: the GET/PUT setting routes (input
 * check, stored setting, `config.apply` push without a restart, activity
 * entry) and the agent event, which only an agent that advertised
 * "hung-detect" may send. Member permissions of the routes are covered by
 * `authz-matrix.test.ts` (they are in `API_ROUTES`).
 */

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
			ActivityLog.deleteMany({}),
			GameServer.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

async function setup(features: string[] = ["hung-detect"]) {
	const { deps, request } = createTestApp();
	const owner = await createUser("hung");
	const server = await createGameServer(owner.id, { status: "active" });
	const id = server._id.toString();
	const agent = new FakeAgent(deps.hub, id, {
		features,
		handlers: { "config.apply": () => ({ ok: true }) },
	});
	await agent.connect();
	const call = (method: string, body?: unknown) =>
		request(owner, method, `/api/servers/${id}/unresponsive`, body);
	return { agent, call, id };
}

const detected = {
	event: "unresponsive",
	failedChecks: 5,
	outcome: "notified",
	phase: "detected",
	unansweredMs: 150_000,
};

describe("unresponsive setting routes", () => {
	itMongo("GET answers the default and whether the agent checks", async () => {
		const { call } = await setup();
		const response = await call("GET");
		expect(response.status).toBe(200);
		expect((await response.json()) as UnresponsiveSettingsDto).toMatchObject({
			action: "notify",
			agentSupported: true,
		});
		const old = await setup([]);
		expect(
			((await (await old.call("GET")).json()) as UnresponsiveSettingsDto)
				.agentSupported
		).toBe(false);
	});

	itMongo("PUT refuses an unknown action and keeps the setting", async () => {
		const { call, id } = await setup();
		const response = await call("PUT", { action: "reboot" });
		expect(response.status).toBe(400);
		expect((await GameServer.findById(id).lean())?.unresponsive).toBeNull();
	});

	itMongo(
		"PUT stores the choice, pushes it to the agent without a restart and logs it",
		async () => {
			const { agent, call, id } = await setup();
			const response = await call("PUT", { action: "restart" });
			expect(response.status).toBe(200);
			expect(((await response.json()) as UnresponsiveSettingsDto).action).toBe(
				"restart"
			);
			expect((await GameServer.findById(id).lean())?.unresponsive).toEqual({
				action: "restart",
			});
			const applied = agent.calls.find(
				(entry) => entry.method === "config.apply"
			)?.params as {
				config: { unresponsive?: { action: string } };
				restart: boolean;
			};
			expect(applied.restart).toBe(false);
			expect(applied.config.unresponsive?.action).toBe("restart");
			const logged = await ActivityLog.findOne({
				type: UNRESPONSIVE_SETTING_ACTIVITY,
			}).lean();
			expect(logged?.message).toBe(
				"When the server stops answering: Tell me and restart it"
			);
		}
	);
});

describe("unresponsive agent events", () => {
	itMongo("are ignored from an agent without hung-detect", async () => {
		const { agent, id } = await setup([]);
		await agent.event(detected);
		expect(
			await ActivityLog.countDocuments({
				serverId: id,
				type: UNRESPONSIVE_ACTIVITY,
			})
		).toBe(0);
	});

	itMongo("record the incident from an agent with hung-detect", async () => {
		const { agent, id } = await setup();
		await agent.event(detected);
		const entry = await ActivityLog.findOne({
			serverId: id,
			type: UNRESPONSIVE_ACTIVITY,
		}).lean();
		expect(entry?.message).toBe(
			"The server is running but stopped answering for 3 minutes. Restart it if players cannot join."
		);
	});
});
