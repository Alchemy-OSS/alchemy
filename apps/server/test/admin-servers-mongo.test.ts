import { describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { planForMemoryMb } from "@alchemy/shared/admin-servers";

import type { AppConfig } from "../src/config";
import { createJobQueue } from "../src/provisioner/held-starts";
import { ServerBus } from "../src/realtime/bus";
import { AdminServerCatalog } from "../src/services/admin-server-options";
import type { AdminServerWiring } from "../src/services/admin-server-wiring";
import { staticAgentBundle } from "../src/services/agent-bundle-host";
import { ServerStore } from "../src/services/server-store";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * `POST /api/admin/servers`: an operator creates a complimentary server
 * with no checkout and no billing, on a provider, region and size the
 * catalog offers; everyone else gets 403 (the other operator routes stay
 * 404) and keeps the paid flow; forged fields and forged picks are refused or
 * ignored on the server, and the pause switch for starts never holds a
 * complimentary server.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

const OPS_EMAIL = "ops@example.test";

const wiring = (): AdminServerWiring =>
	({
		agentApiUrl: "https://api.example.com",
		bundle: staticAgentBundle({
			sha256: "d".repeat(64),
			url: "https://api.example.com/agent-bundle/dddd.js",
		}),
		catalog: new AdminServerCatalog({
			azure: { regions: new Map([["eastasia", "/subnets/servers"]]) },
			azureSizes: ["Standard_B2als_v2", "Standard_B2as_v2"],
			hetzner: null,
			hetznerReader: null,
		}),
		hetznerCloud: null,
	}) as unknown as AdminServerWiring;

const setup = (
	options: {
		billingMode?: "disabled" | "subscription";
		config?: Partial<AppConfig>;
		polar?: PolarClient;
	} = {}
) =>
	createTestApp({
		adminServers: wiring(),
		billingMode: options.billingMode,
		config: { adminEmails: new Set([OPS_EMAIL]), ...options.config },
		polar: options.polar,
		products: { ember: "prod_ember", spark: "prod_spark" },
	});

const operator = () => createUser("ops", { email: OPS_EMAIL });

const CREATE = {
	acceptEula: true,
	gameId: "minecraft-java",
	name: "Ops castle",
	provider: "azure",
	region: "eastasia",
	size: "Standard_B2as_v2",
} as const;

const errorCode = async (response: Response) =>
	((await response.json()) as { error: { code: string } }).error.code;

describe("complimentary servers: who may create them", () => {
	itMongo("an operator creates one: no checkout, never billed", async () => {
		const { request } = setup();
		const ops = await operator();
		const response = await request(ops, "POST", "/api/admin/servers", CREATE);
		expect(response.status).toBe(201);
		const body = (await response.json()) as {
			checkoutUrl: string | null;
			server: { complimentary: unknown; id: string; planId: string };
		};
		expect(body.checkoutUrl).toBeNull();
		expect(body.server.complimentary).toEqual({
			provider: "azure",
			region: "eastasia",
			size: "Standard_B2as_v2",
		});
		const stored = await GameServer.findById(body.server.id).lean().exec();
		expect(stored?.billing?.mode).toBe("free");
		expect(stored?.userId).toBe(ops.id);
		expect(String(stored?.planId)).toBe(String(planForMemoryMb(8192)?.id));
		expect(stored?.staticIp).toBe(false);
		// The size's vCPUs cap the game's CPU limit (Standard_B2as_v2: 2).
		expect(stored?.complimentary).toMatchObject({
			createdBy: OPS_EMAIL,
			vcpu: 2,
		});
		const jobs = await ProvisionJob.find({ serverId: body.server.id }).lean();
		expect(jobs.map((job) => job.action)).toEqual(["deploy"]);
	});

	itMongo("the options list only what is configured", async () => {
		const { request } = setup();
		const response = await request(
			await operator(),
			"GET",
			"/api/admin/servers/options"
		);
		expect(response.status).toBe(200);
		const { providers } = (await response.json()) as {
			providers: { id: string; regions: { id: string }[] }[];
		};
		expect(providers.map((provider) => provider.id)).toEqual(["azure"]);
		expect(providers[0]?.regions.map((region) => region.id)).toEqual([
			"eastasia",
		]);
	});

	itMongo("a non-operator gets 403 and nothing is created", async () => {
		const { request } = setup();
		const user = await createUser("player");
		for (const [method, path, body] of [
			["GET", "/api/admin/servers/options", undefined],
			["POST", "/api/admin/servers", CREATE],
		] as const) {
			const response = await request(user, method, path, body);
			expect(response.status).toBe(403);
			expect(await response.json()).toMatchObject({
				error: { code: "forbidden" },
			});
		}
		// The other operator routes stay undiscoverable.
		expect((await request(user, "GET", "/api/admin/fleet")).status).toBe(404);
		// An unverified address on the operator list is not an operator.
		const spoof = await createUser("spoof", {
			email: OPS_EMAIL,
			emailVerified: false,
		});
		expect(
			(await request(spoof, "POST", "/api/admin/servers", CREATE)).status
		).toBe(403);
		expect(
			(await request(null, "POST", "/api/admin/servers", CREATE)).status
		).toBe(401);
		expect(await GameServer.countDocuments({}).exec()).toBe(0);
		expect(await ProvisionJob.countDocuments({}).exec()).toBe(0);
	});

	itMongo(
		"a non-operator's forged fields on the paid create are dropped: checkout as always",
		async () => {
			const checkouts: unknown[] = [];
			const polar = {
				checkouts: {
					create: (args: unknown) => {
						checkouts.push(args);
						return Promise.resolve({
							id: "chk_1",
							url: "https://polar.test/checkout",
						});
					},
				},
			} as unknown as PolarClient;
			const { request } = setup({ billingMode: "subscription", polar });
			const user = await createUser("player");
			const response = await request(user, "POST", "/api/servers", {
				acceptEula: true,
				billing: { mode: "free" },
				complimentary: { provider: "azure", region: "eastasia", size: "x" },
				gameId: "minecraft-java",
				location: "hel1",
				name: "Not free",
				planId: "ember",
			});
			expect(response.status).toBe(201);
			const body = (await response.json()) as {
				checkoutUrl: string | null;
				server: { complimentary: unknown; id: string };
			};
			expect(body.checkoutUrl).toBe("https://polar.test/checkout");
			expect(body.server.complimentary ?? null).toBeNull();
			expect(checkouts).toHaveLength(1);
			const stored = await GameServer.findById(body.server.id).lean().exec();
			expect(stored?.billing?.mode).toBe("subscription");
			expect(stored?.complimentary ?? null).toBeNull();
		}
	);
});

describe("complimentary servers: forged requests", () => {
	itMongo("picks the catalog does not offer are refused with 400", async () => {
		const { request } = setup();
		const ops = await operator();
		const forged = [
			{ ...CREATE, provider: "gcp" },
			{ ...CREATE, region: "westeurope" },
			{ ...CREATE, size: "Standard_D96as_v5" },
			{ ...CREATE, provider: "hetzner", region: "fsn1", size: "cpx32" },
			{ ...CREATE, region: "../../subscriptions" },
			{ ...CREATE, acceptEula: undefined },
		];
		for (const body of forged) {
			const response = await request(ops, "POST", "/api/admin/servers", body);
			expect(response.status).toBe(400);
		}
		expect(await GameServer.countDocuments({}).exec()).toBe(0);
	});

	itMongo(
		"fields the operator does not pick are set by the server, not the body",
		async () => {
			const { request } = setup();
			const ops = await operator();
			const response = await request(ops, "POST", "/api/admin/servers", {
				...CREATE,
				billing: { mode: "subscription", subscriptionId: "sub_x" },
				planId: "titan",
				staticIp: true,
				userId: "someone-else",
			});
			expect(response.status).toBe(201);
			const { server } = (await response.json()) as { server: { id: string } };
			const stored = await GameServer.findById(server.id).lean().exec();
			expect(stored?.billing).toMatchObject({ mode: "free" });
			expect(stored?.billing?.subscriptionId ?? null).toBeNull();
			expect(String(stored?.planId)).toBe(String(planForMemoryMb(8192)?.id));
			expect(stored?.staticIp).toBe(false);
			expect(stored?.userId).toBe(ops.id);
		}
	);

	itMongo("without a configured provider the create is refused", async () => {
		const { request } = createTestApp({
			config: { adminEmails: new Set([OPS_EMAIL]) },
		});
		const ops = await operator();
		expect(
			(await request(ops, "POST", "/api/admin/servers", CREATE)).status
		).toBe(400);
		const options = await request(ops, "GET", "/api/admin/servers/options");
		expect(await options.json()).toEqual({ providers: [] });
	});

	itMongo("ADMIN_SERVERS_MAX caps live servers with a 409", async () => {
		const { request } = setup({
			config: {
				adminServers: {
					agentApiUrl: "https://api.example.com",
					azureSizes: ["Standard_B2as_v2"],
					hetzner: null,
					max: 2,
				},
			},
		});
		const ops = await operator();
		const create = () => request(ops, "POST", "/api/admin/servers", CREATE);
		const first = await create();
		expect(first.status).toBe(201);
		expect((await create()).status).toBe(201);
		const third = await create();
		expect(third.status).toBe(409);
		expect(await errorCode(third)).toBe("admin_servers_max");
		expect(await GameServer.countDocuments({ name: "Ops castle" })).toBe(2);
		// A deleted one no longer counts.
		const { server } = (await first.json()) as { server: { id: string } };
		await GameServer.updateOne(
			{ _id: server.id },
			{ $set: { status: "deleted" } }
		);
		expect((await create()).status).toBe(201);
	});
});

describe("complimentary servers: once created", () => {
	itMongo("take no plan change and no add-on (409)", async () => {
		const { request } = setup();
		const ops = await operator();
		const server = await createGameServer(ops.id, {
			complimentary: {
				createdAt: new Date(),
				createdBy: OPS_EMAIL,
				provider: "azure",
				region: "eastasia",
				size: "Standard_B2as_v2",
			},
			// As the admin create stores it (no record means a legacy "on").
			staticIp: false,
		});
		const plan = await request(ops, "POST", `/api/servers/${server._id}/plan`, {
			planId: "blaze",
		});
		expect(plan.status).toBe(409);
		expect(await errorCode(plan)).toBe("complimentary_server");
		const addon = await request(
			ops,
			"POST",
			`/api/servers/${server._id}/addons/static-ip`,
			{}
		);
		expect(addon.status).toBe(409);
		expect(await errorCode(addon)).toBe("complimentary_server");
		expect((await GameServer.findById(server._id).lean())?.planId).toBe(
			"ember"
		);
	});

	itMongo("appear in the operator's own server list", async () => {
		const { request } = setup();
		const ops = await operator();
		await request(ops, "POST", "/api/admin/servers", CREATE);
		const list = await request(ops, "GET", "/api/servers");
		expect(list.status).toBe(200);
		const text = JSON.stringify(await list.json());
		expect(text).toContain("Ops castle");
		expect(text).toContain("Standard_B2as_v2");
	});

	itMongo("are stopped and deleted like any other server", async () => {
		const { request } = setup();
		const ops = await operator();
		const created = await request(ops, "POST", "/api/admin/servers", CREATE);
		const { server } = (await created.json()) as { server: { id: string } };
		await GameServer.updateOne(
			{ _id: server.id },
			{ $set: { status: "active" } }
		);
		await ProvisionJob.deleteMany({});
		const stop = await request(
			ops,
			"POST",
			`/api/servers/${server.id}/hibernate`
		);
		expect(stop.status).toBe(200);
		const deleted = await request(ops, "DELETE", `/api/servers/${server.id}`);
		expect(deleted.status).toBe(200);
		const jobs = await ProvisionJob.find({ serverId: server.id }).lean();
		const actions = jobs.map((job) => job.action);
		expect(actions).toContain("hibernate");
		expect(actions).toContain("destroy");
	});
});

describe("complimentary servers: the pause switch for starts", () => {
	itMongo(
		"a create while starts are paused is accepted and its deploy is not held",
		async () => {
			const { request } = setup({ config: { startsPaused: true } });
			const ops = await operator();
			const response = await request(ops, "POST", "/api/admin/servers", CREATE);
			expect(response.status).toBe(201);
			const { server } = (await response.json()) as { server: { id: string } };
			const queue = createJobQueue(
				{ startsPaused: true },
				new ServerStore(new ServerBus(), { dnsZone: null })
			);
			const claimed = await queue.claimNext("worker-1");
			expect(claimed).toMatchObject({ action: "deploy", status: "running" });
			expect(String(claimed?.serverId)).toBe(server.id);
		}
	);

	itMongo(
		"wake, start and redeploy work while paused; a paid server's are refused",
		async () => {
			const { request } = setup({ config: { startsPaused: true } });
			const ops = await operator();
			const complimentary = {
				createdAt: new Date(),
				createdBy: OPS_EMAIL,
				provider: "azure",
				region: "eastasia",
				size: "Standard_B2als_v2",
			};
			const asleep = { desiredState: "hibernated", status: "hibernated" };
			const cases = [
				{ action: "wake", body: undefined, fields: asleep, path: "wake" },
				{
					action: "wake",
					body: { action: "start" },
					fields: asleep,
					path: "power",
				},
				{ action: "redeploy", body: undefined, fields: {}, path: "redeploy" },
			] as const;
			for (const { action, body, fields, path } of cases) {
				const paid = await createGameServer(ops.id, fields);
				const free = await createGameServer(ops.id, {
					...fields,
					complimentary,
				});
				const refused = await request(
					ops,
					"POST",
					`/api/servers/${paid._id}/${path}`,
					body
				);
				expect(refused.status).toBe(503);
				expect(await errorCode(refused)).toBe("starts_paused");
				expect(await ProvisionJob.countDocuments({ serverId: paid._id })).toBe(
					0
				);
				const accepted = await request(
					ops,
					"POST",
					`/api/servers/${free._id}/${path}`,
					body
				);
				expect(accepted.ok).toBe(true);
				const jobs = await ProvisionJob.find({ serverId: free._id }).lean();
				expect(jobs.map((job) => job.action)).toEqual([action]);
			}
		}
	);

	itMongo("a paid server's start is still held", async () => {
		const store = new ServerStore(new ServerBus(), { dnsZone: null });
		const queue = createJobQueue({ startsPaused: true }, store);
		const paid = await createGameServer("owner", { status: "queued" });
		await queue.enqueue(paid._id.toString(), "deploy");
		expect(await queue.claimNext("worker-1")).toBeNull();
		const comp = await createGameServer("owner", {
			complimentary: {
				createdAt: new Date(),
				createdBy: OPS_EMAIL,
				provider: "hetzner",
				region: "fsn1",
				size: "cpx32",
			},
			status: "queued",
		});
		await queue.enqueue(comp._id.toString(), "wake");
		const claimed = await queue.claimNext("worker-1");
		expect(claimed?.action).toBe("wake");
		expect(String(claimed?.serverId)).toBe(comp._id.toString());
		expect(await queue.claimNext("worker-1")).toBeNull();
	});
});
