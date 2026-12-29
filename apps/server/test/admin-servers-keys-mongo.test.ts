import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type {
	ApiKeyDto,
	ApiKeyScope,
	CreateApiKeyResponse,
} from "@alchemy/shared/api-keys";
import { API_ROUTES } from "@alchemy/shared/openapi";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import type { AppConfig } from "../src/config";
import { AdminServerCatalog } from "../src/services/admin-server-options";
import type { AdminServerWiring } from "../src/services/admin-server-wiring";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * An operator's API key that creates complimentary servers (`createServers`)
 * and reaches only the servers it created, up to its limit; every other key
 * and every other operator route stays closed to keys. Then the player ports
 * of a complimentary server: closed at creation, opened and closed later.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

const OPS_EMAIL = "ops@example.test";
const CREATE = {
	gameId: "tf2",
	name: "Bot arena",
	provider: "azure",
	region: "eastasia",
	size: "Standard_B2als_v2",
} as const;

const wiring = (): AdminServerWiring =>
	({
		agentApiUrl: "https://api.example.com",
		bundle: staticAgentBundle({
			sha256: "d".repeat(64),
			url: "https://api.example.com/agent-bundle/dddd.js",
		}),
		catalog: new AdminServerCatalog({
			azure: { regions: new Map([["eastasia", "/subnets/servers"]]) },
			azureSizes: ["Standard_B2als_v2"],
			hetzner: null,
			hetznerReader: null,
		}),
		hetznerCloud: null,
	}) as unknown as AdminServerWiring;

const SERVER_KEY: ApiKeyScope = {
	createServers: { max: 2 },
	ownerKey: true,
	permissions: ["power", "console.read", "settings", "delete"],
	serverIds: "created",
};
const WIDE_KEY: ApiKeyScope = {
	ownerKey: true,
	permissions: [...PERMISSIONS],
	serverIds: "*",
};

interface Answer {
	body: { error?: { code: string }; server?: { id: string } };
	status: number;
}

function world(config: Partial<AppConfig> = {}) {
	const t = createTestApp({
		adminServers: wiring(),
		config: { adminEmails: new Set([OPS_EMAIL]), ...config },
	});
	const mint = async (user: TestUser, scope: ApiKeyScope) =>
		await t.request(user, "POST", "/api/account/api-keys", {
			name: "service",
			scope,
		});
	const key = async (user: TestUser, scope: ApiKeyScope) => {
		const response = await mint(user, scope);
		expect(response.status).toBe(201);
		return (await response.json()) as CreateApiKeyResponse;
	};
	const call = async (
		secret: string,
		method: string,
		path: string,
		body?: unknown
	): Promise<Answer> => {
		const response = await t.app.request(path, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				authorization: `Bearer ${secret}`,
				"content-type": "application/json",
			},
			method,
		});
		const text = await response.text();
		return {
			body: text.startsWith("{") ? JSON.parse(text) : {},
			status: response.status,
		};
	};
	return { call, key, mint, t };
}

const operator = () => createUser("ops", { email: OPS_EMAIL });

describe("an operator's key that creates servers", () => {
	itMongo("creates one, logged with the key, and manages it", async () => {
		const { call, key } = world();
		const { apiKey, key: secret } = await key(await operator(), SERVER_KEY);
		expect(
			(await call(secret, "GET", "/api/admin/servers/options")).status
		).toBe(200);
		const created = await call(secret, "POST", "/api/admin/servers", CREATE);
		expect(created.status).toBe(201);
		const id = created.body.server?.id ?? "";
		const stored = await GameServer.findById(id).lean().exec();
		expect(stored?.billing?.mode).toBe("free");
		expect(stored?.complimentary?.createdByKeyId).toBe(apiKey.id);
		const entry = await ActivityLog.findOne({
			serverId: id,
			type: "server.created",
		}).lean();
		expect(entry).toMatchObject({ actorType: "api_key" });
		expect(JSON.stringify(entry)).toContain(apiKey.id);
		expect((await call(secret, "GET", `/api/servers/${id}`)).status).toBe(200);
		expect(
			(await call(secret, "PATCH", `/api/servers/${id}`, { name: "Bots two" }))
				.status
		).toBe(200);
		expect((await call(secret, "DELETE", `/api/servers/${id}`)).status).toBe(
			200
		);
	});

	itMongo("reaches no other server of the operator", async () => {
		const { call, key } = world();
		const ops = await operator();
		const { key: secret } = await key(ops, SERVER_KEY);
		const { key: second } = await key(ops, SERVER_KEY);
		const mine = await createGameServer(ops.id);
		const path = `/api/servers/${mine._id}`;
		expect((await call(secret, "GET", path)).status).toBe(404);
		expect((await call(secret, "DELETE", path)).status).toBe(404);
		const created = await call(secret, "POST", "/api/admin/servers", CREATE);
		const made = `/api/servers/${created.body.server?.id}`;
		expect((await call(second, "GET", made)).status).toBe(404);
		const list = await call(secret, "GET", "/api/servers");
		expect(
			(list.body as { servers?: { id: string }[] }).servers?.map((s) => s.id)
		).toEqual([created.body.server?.id ?? ""]);
	});

	itMongo("stops at its own limit, also for creates at once", async () => {
		const { call, key } = world();
		const { key: secret } = await key(await operator(), SERVER_KEY);
		const create = () => call(secret, "POST", "/api/admin/servers", CREATE);
		const answers = await Promise.all([create(), create(), create()]);
		expect(answers.map((a) => a.status).sort()).toEqual([201, 201, 409]);
		expect(answers.find((a) => a.status === 409)?.body.error?.code).toBe(
			"api_key_servers_max"
		);
		const first = answers.find((a) => a.status === 201)?.body.server?.id;
		await GameServer.updateOne({ _id: first }, { $set: { status: "deleted" } });
		expect((await create()).status).toBe(201);
	});

	itMongo("ADMIN_SERVERS_MAX holds for keys too", async () => {
		const { call, key } = world({
			adminServers: {
				agentApiUrl: "https://api.example.com",
				azureSizes: ["Standard_B2als_v2"],
				hetzner: null,
				max: 1,
			},
		});
		const { key: secret } = await key(await operator(), SERVER_KEY);
		const create = () => call(secret, "POST", "/api/admin/servers", CREATE);
		expect((await create()).status).toBe(201);
		const second = await create();
		expect(second.status).toBe(409);
		expect(second.body.error?.code).toBe("admin_servers_max");
	});

	itMongo("other keys create nothing", async () => {
		const { call, key } = world();
		const ops = await operator();
		const player = await createUser("player");
		const own = await createGameServer(ops.id);
		const keys = [
			await key(ops, WIDE_KEY),
			await key(ops, { ...WIDE_KEY, serverIds: [own._id.toString()] }),
			await key(player, WIDE_KEY),
		];
		for (const { key: secret } of keys) {
			for (const [method, path, body] of [
				["GET", "/api/admin/servers/options", undefined],
				["POST", "/api/admin/servers", CREATE],
			] as const) {
				const answer = await call(secret, method, path, body);
				expect(answer.status).toBe(403);
				expect(answer.body.error?.code).toBe("forbidden");
			}
		}
		expect(await GameServer.countDocuments({ name: CREATE.name })).toBe(0);
	});

	itMongo("every other operator route refuses the key", async () => {
		const { call, key } = world();
		const { key: secret } = await key(await operator(), SERVER_KEY);
		const open = API_ROUTES.filter(
			(route) => route.operatorKey === "createServers"
		);
		expect(open.map((route) => `${route.method} ${route.path}`).sort()).toEqual(
			["GET /api/admin/servers/options", "POST /api/admin/servers"]
		);
		const closed = API_ROUTES.filter(
			(route) => route.auth === "operator" && !route.operatorKey
		);
		expect(closed.length).toBeGreaterThan(0);
		// Routes for another scope (`adoptServers`) refuse this key too.
		for (const route of API_ROUTES.filter(
			(item) => item.operatorKey && item.operatorKey !== "createServers"
		)) {
			const path = route.path.replace(/\{[^}]+\}/g, "65f0000000000000000000cc");
			const answer = await call(secret, route.method, path, {});
			expect(`${path} ${answer.status}`).toBe(`${path} 403`);
			expect(answer.body.error?.code).toBe("forbidden");
		}
		for (const route of closed) {
			const path = route.path.replace(/\{[^}]+\}/g, "65f0000000000000000000cc");
			const answer = await call(
				secret,
				route.method,
				path,
				route.method === "GET" ? undefined : {}
			);
			expect(`${path} ${answer.status}`).toBe(`${path} 403`);
			expect(answer.body.error?.code).toBe("session_required");
		}
	});

	itMongo("stops when its user is no longer an operator", async () => {
		const ops = await operator();
		const { key: secret } = await world().key(ops, SERVER_KEY);
		const after = world({ adminEmails: new Set(["other@example.test"]) });
		expect(
			(await after.call(secret, "POST", "/api/admin/servers", CREATE)).status
		).toBe(403);
	});

	itMongo("only operators make one, and never with all servers", async () => {
		const { key, mint, t } = world();
		const ops = await operator();
		const player = await createUser("player");
		expect((await mint(player, SERVER_KEY)).status).toBe(403);
		expect(
			(await mint(player, { ...WIDE_KEY, serverIds: "created" })).status
		).toBe(403);
		expect(
			(await mint(ops, { ...WIDE_KEY, createServers: { max: 1 } })).status
		).toBe(400);
		const plain = await key(player, WIDE_KEY);
		const path = `/api/account/api-keys/${plain.apiKey.id}`;
		expect(
			(await t.request(player, "PATCH", path, { scope: SERVER_KEY })).status
		).toBe(403);
		// The list shows the scope as it was given, not the ids behind it.
		await key(ops, SERVER_KEY);
		const list = await t.request(ops, "GET", "/api/account/api-keys");
		const { keys } = (await list.json()) as { keys: ApiKeyDto[] };
		expect(keys[0]?.scope).toMatchObject({
			createServers: { max: 2 },
			serverIds: "created",
		});
	});
});

describe("complimentary servers: player ports", () => {
	itMongo(
		"created closed, then opened and closed by a network job",
		async () => {
			const { t } = world();
			const ops = await operator();
			const response = await t.request(ops, "POST", "/api/admin/servers", {
				...CREATE,
				inbound: "closed",
			});
			expect(response.status).toBe(201);
			const { server } = (await response.json()) as {
				server: { complimentary: { inbound?: string }; id: string };
			};
			expect(server.complimentary.inbound).toBe("closed");
			await GameServer.updateOne(
				{ _id: server.id },
				{ $set: { status: "active" } }
			);
			for (const inbound of ["open", "closed"] as const) {
				await ProvisionJob.deleteMany({});
				const path = `/api/servers/${server.id}`;
				const patched = await t.request(ops, "PATCH", path, { inbound });
				expect(patched.status).toBe(200);
				const stored = await GameServer.findById(server.id).lean().exec();
				expect(stored?.complimentary).toMatchObject({
					inbound,
					provider: "azure",
				});
				const jobs = await ProvisionJob.find({ serverId: server.id }).lean();
				expect(jobs.map((job) => [job.action, job.scope])).toEqual([
					["redeploy", "network"],
				]);
			}
		}
	);

	itMongo(
		"a server is open unless asked, and others cannot close",
		async () => {
			const { t } = world();
			const ops = await operator();
			const response = await t.request(
				ops,
				"POST",
				"/api/admin/servers",
				CREATE
			);
			const { server } = (await response.json()) as {
				server: { complimentary: { inbound?: string }; id: string };
			};
			expect(server.complimentary.inbound).toBeUndefined();
			const paid = await createGameServer(ops.id);
			const refused = await t.request(
				ops,
				"PATCH",
				`/api/servers/${paid._id}`,
				{
					inbound: "closed",
				}
			);
			expect(refused.status).toBe(409);
		}
	);
});
