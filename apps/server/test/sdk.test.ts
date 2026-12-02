import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";
import { websocket } from "hono/bun";
import mongoose from "mongoose";

import {
	Alchemy,
	ApiError,
	Autoscaler,
	type ServerSocketMessage,
	type Stats,
} from "../../../packages/sdk/src/index";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";
import { waitFor } from "./helpers/wait";

/**
 * The public SDK (`packages/sdk`) against the real app: every request goes
 * through the same middleware, API key check and route handlers as in
 * production; only the network is replaced by `app.request`.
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
			GameServer.deleteMany({}),
			ActivityLog.deleteMany({}),
			ProvisionJob.deleteMany({}),
			mongoose.connection.collection("user").deleteMany({}),
			mongoose.connection.collection("apikey").deleteMany({}),
		]);
	}
});

const itMongo = mongoTest(() => mongo);

type TestApp = ReturnType<typeof createTestApp>;

const OWNER_SCOPE = {
	ownerKey: true,
	permissions: [...PERMISSIONS],
	serverIds: "*",
};

async function createKey(
	app: TestApp,
	user: TestUser,
	scope: Record<string, unknown> = OWNER_SCOPE
): Promise<string> {
	const response = await app.request(user, "POST", "/api/account/api-keys", {
		name: "sdk",
		scope,
	});
	expect(response.status).toBe(201);
	return ((await response.json()) as CreateApiKeyResponse).key;
}

/** An SDK client whose requests are served by the in-process app. */
async function sdkFor(
	app: TestApp,
	user: TestUser,
	scope: Record<string, unknown> = OWNER_SCOPE
): Promise<Alchemy> {
	const key = await createKey(app, user, scope);
	return new Alchemy({
		apiKey: key,
		baseUrl: "http://localhost",
		fetch: ((input: string | URL | Request, init?: RequestInit) =>
			Promise.resolve(app.app.request(String(input), init))) as typeof fetch,
		maxRetries: 0,
	});
}

function stats(overrides: Partial<Stats> = {}): Stats {
	return {
		cpuPercent: 40,
		diskTotalBytes: 1000,
		diskUsedBytes: 100,
		memoryBytes: 950,
		memoryLimitBytes: 1000,
		netRxBytes: 0,
		netTxBytes: 0,
		players: { max: 20, online: 0 },
		timestamp: Date.now(),
		uptimeSeconds: 60,
		...overrides,
	};
}

describe("SDK against the API", () => {
	itMongo("an owner key reads, controls and resizes a server", async () => {
		const app = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, { planId: "spark" });
		const id = server._id.toString();
		const agent = new FakeAgent(app.deps.hub, id, {
			handlers: {
				"console.command": () => ({ ok: true }),
				"status.get": () => ({
					config: null,
					state: "running",
					stats: stats({ players: { max: 20, online: 3 } }),
				}),
			},
		});
		await agent.connect();
		const sdk = await sdkFor(app, owner);

		const list = await sdk.servers.list();
		expect(list.map((s) => s.id)).toEqual([id]);
		expect(list[0]?.access?.role).toBe("owner");

		const renamed = await sdk.servers.update(id, { name: "Renamed by SDK" });
		expect(renamed.name).toBe("Renamed by SDK");
		expect((await sdk.servers.get(id)).name).toBe("Renamed by SDK");

		await sdk.servers.command(id, "say hello");
		expect(agent.calls).toContainEqual({
			method: "console.command",
			params: { command: "say hello" },
		});

		const live = await sdk.servers.stats(id);
		expect(live.state).toBe("running");
		expect(live.stats?.players).toEqual({ max: 20, online: 3 });

		const change = await sdk.servers.changePlan(id, "ember");
		expect(["immediate", "redeploy", "hibernate_then_redeploy"]).toContain(
			change.apply
		);
		const after = await GameServer.findById(id).lean().exec();
		expect([after?.planId, after?.pendingPlanId]).toContain("ember");

		// The owner sees that a key, not a person, did all of this.
		const activity = await sdk.servers.activity(id);
		expect(activity.some((entry) => entry.actorType === "api_key")).toBe(true);
	});

	itMongo("a scoped key gets typed errors outside its scope", async () => {
		const app = createTestApp();
		const owner = await createUser("owner");
		const inScope = await createGameServer(owner.id);
		const other = await createGameServer(owner.id, { slug: "mc-other1" });
		const sdk = await sdkFor(app, owner, {
			permissions: ["console.read", "power"],
			serverIds: [inScope._id.toString()],
		});

		expect((await sdk.servers.list()).map((s) => s.id)).toEqual([
			inScope._id.toString(),
		]);
		const hidden = await sdk.servers.get(other._id.toString()).catch((e) => e);
		expect(hidden).toBeInstanceOf(ApiError);
		expect(hidden.status).toBe(404);
		expect(hidden.code).toBe("not_found");

		const id = inScope._id.toString();
		const denied = await sdk.servers.update(id, { name: "No" }).catch((e) => e);
		expect(denied.status).toBe(403);
		expect(denied.code).toBe("forbidden");
		// A plan change costs money: only an owner key may do it.
		const plan = await sdk.servers.changePlan(id, "blaze").catch((e) => e);
		expect(plan.status).toBe(403);
		// Creating servers needs an owner key scoped to all servers.
		const created = await sdk.servers
			.create({
				acceptEula: true,
				gameId: "minecraft-java",
				location: "fsn1",
				name: "Not allowed",
				planId: "spark",
			})
			.catch((e) => e);
		expect(created.status).toBe(403);
		expect(await GameServer.countDocuments({}).exec()).toBe(2);
	});

	itMongo("a wrong key is refused", async () => {
		const app = createTestApp();
		const sdk = new Alchemy({
			apiKey: "agc_not_a_real_key",
			baseUrl: "http://localhost",
			fetch: ((input: string | URL | Request, init?: RequestInit) =>
				Promise.resolve(app.app.request(String(input), init))) as typeof fetch,
		});
		const error = await sdk.servers.list().catch((e) => e);
		expect(error).toBeInstanceOf(ApiError);
		expect(error.status).toBe(401);
	});

	itMongo("an owner key creates and deletes a server", async () => {
		const app = createTestApp();
		const owner = await createUser("owner");
		const sdk = await sdkFor(app, owner);
		const { checkoutUrl, server } = await sdk.servers.create({
			acceptEula: true,
			gameId: "minecraft-java",
			location: "fsn1",
			name: "Made by SDK",
			planId: "spark",
		});
		// Billing is off in this test, so there is nothing to pay.
		expect(checkoutUrl).toBeNull();
		expect(server.status).toBe("queued");
		expect(server.planId).toBe("spark");
		expect((await sdk.servers.list()).map((s) => s.id)).toEqual([server.id]);

		await sdk.servers.delete(server.id);
		const gone = await sdk.servers.get(server.id).catch((e) => e);
		const status = gone instanceof ApiError ? "gone" : gone.status;
		expect(["gone", "deleting", "deleted"]).toContain(status);
	});

	itMongo("the autoscaler moves a loaded, empty server up a plan", async () => {
		const app = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, { planId: "spark" });
		const id = server._id.toString();
		const agent = new FakeAgent(app.deps.hub, id, {
			handlers: {
				"status.get": () => ({
					config: null,
					state: "running",
					stats: stats(),
				}),
			},
		});
		await agent.connect();
		const sdk = await sdkFor(app, owner);

		let now = Date.now();
		const decisions: string[] = [];
		const scaler = new Autoscaler(
			sdk,
			id,
			{ plans: ["spark", "ember", "blaze"] },
			{
				now: () => now,
				onDecision: (decision) => decisions.push(decision.action),
			}
		);
		// 95% memory with nobody online, sampled once a minute for ten minutes.
		for (let minute = 0; minute <= 10; minute += 1) {
			await scaler.tick();
			now += 60_000;
		}
		expect(decisions.at(-1)).toBe("up");
		expect(decisions.filter((action) => action === "up")).toHaveLength(1);
		const after = await GameServer.findById(id).lean().exec();
		expect([after?.planId, after?.pendingPlanId]).toContain("ember");
	});

	itMongo(
		"over a real port: the live connection and the CLI",
		async () => {
			const app = createTestApp();
			const owner = await createUser("owner");
			const server = await createGameServer(owner.id, { name: "Lobby" });
			const id = server._id.toString();
			const agent = new FakeAgent(app.deps.hub, id, {
				handlers: {
					"console.command": () => ({ ok: true }),
					"status.get": () => ({
						config: null,
						state: "running",
						stats: stats({ players: { max: 20, online: 4 } }),
					}),
				},
			});
			await agent.connect();
			const key = await createKey(app, owner);
			const http = Bun.serve({
				fetch: app.app.fetch,
				hostname: "127.0.0.1",
				port: 0,
				websocket,
			});
			const baseUrl = `http://127.0.0.1:${http.port}`;
			try {
				// The SDK with the real fetch and the real WebSocket.
				const sdk = new Alchemy({ apiKey: key, baseUrl });
				const frames: ServerSocketMessage[] = [];
				const lines: string[] = [];
				const live = sdk.servers.connect(id, {
					console: (frame) => lines.push(...frame.lines),
					onMessage: (frame) => frames.push(frame),
				});
				const until = (done: () => boolean) =>
					waitFor(done, { message: "the live socket" });
				await until(() => frames.some((frame) => frame.type === "init"));
				const init = frames.find((frame) => frame.type === "init");
				expect(init?.type === "init" && init.server.name).toBe("Lobby");

				app.deps.bus.appendConsole(id, ["[INFO] Steve joined the game"]);
				await until(() => lines.includes("[INFO] Steve joined the game"));

				expect(live.command("list")).toBe(true);
				await until(() =>
					agent.calls.some(
						(call) =>
							call.method === "console.command" &&
							(call.params as { command: string }).command === "list"
					)
				);
				live.close();
				await live.closed;

				// The CLI as a separate process, the way a user runs it.
				const cli = async (...args: string[]) => {
					const proc = Bun.spawn(
						[process.execPath, "../../../packages/sdk/src/cli.ts", ...args],
						{
							cwd: import.meta.dir,
							env: {
								...process.env,
								ALCHEMY_API_KEY: key,
								ALCHEMY_API_URL: baseUrl,
							},
							stderr: "pipe",
							stdout: "pipe",
						}
					);
					const [stdout, stderr, code] = await Promise.all([
						new Response(proc.stdout).text(),
						new Response(proc.stderr).text(),
						proc.exited,
					]);
					return { code, stderr, stdout };
				};
				const list = await cli("servers");
				expect(list.code).toBe(0);
				expect(list.stdout).toContain("Lobby");
				expect(list.stdout).toContain(id);

				// A pipe is not a terminal, so the CLI answers in JSON without --json.
				const status = await cli("status", "lobby");
				const piped = JSON.parse(status.stdout);
				expect(piped.server.id).toBe(id);
				expect(piped.stats.players).toEqual({ max: 20, online: 4 });

				const asJson = await cli("status", id, "--json");
				expect(JSON.parse(asJson.stdout).server.id).toBe(id);

				const said = await cli("cmd", "Lobby", "say", "hello", "world");
				expect(said.code).toBe(0);
				expect(agent.calls).toContainEqual({
					method: "console.command",
					params: { command: "say hello world" },
				});

				const unknown = await cli("status", "nope");
				expect(unknown.code).toBe(2);
				// In JSON mode the error is one document on stdout.
				expect(JSON.parse(unknown.stdout).error.message).toContain(
					"No server matches"
				);
				// Nothing the CLI prints may contain the key.
				expect(
					list.stdout + status.stdout + asJson.stdout + unknown.stdout
				).not.toContain(key);
			} finally {
				http.stop(true);
			}
		},
		120_000
	);
});
