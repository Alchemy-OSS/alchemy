import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { GameServerDto } from "@alchemy/shared/api";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";
import type { FleetResponse } from "@alchemy/shared/fleet";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import {
	checkMachines,
	MACHINE_GONE_AFTER_MS,
	MACHINE_GONE_MESSAGE,
} from "../src/services/machine-gone";
import { helloUpdate } from "../src/tunnel/hello-update";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/** #36: a machine deleted outside Alchemy must not stay listed as a server. */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob, ActivityLog],
});

const OPS_EMAIL = "ops@example.test";
const LONG_AGO = new Date(Date.now() - MACHINE_GONE_AFTER_MS - 60_000);

const world = () => {
	const t = createTestApp({ config: { adminEmails: new Set([OPS_EMAIL]) } });
	const check = (exists: () => Promise<boolean | null>) =>
		checkMachines({ ...t.deps, driver: { machineExists: exists } });
	return {
		...t,
		check,
		found: () => check(() => Promise.resolve(true)),
		gone: () => check(() => Promise.resolve(false)),
	};
};

/** An Azure server of an admin whose agent left long ago. */
const azureServer = (userId: string, fields: Record<string, unknown> = {}) =>
	createGameServer(userId, {
		agentConnected: false,
		complimentary: {
			createdAt: LONG_AGO,
			createdBy: OPS_EMAIL,
			provider: "azure",
			region: "eastasia",
			size: "Standard_B2als_v2",
		},
		hostname: "castle-vm",
		ipv4: "203.0.113.7",
		lastSeenAt: LONG_AGO,
		location: "ash",
		status: "unreachable",
		...fields,
	});

const reload = async (server: GameServerDoc) =>
	(await GameServer.findById(server._id).exec()) as GameServerDoc;

const json = async <T>(response: Response | Promise<Response>) =>
	(await (await response).json()) as T;

describe("a machine deleted outside Alchemy", () => {
	itMongo("is marked, and its record claims no address", async () => {
		const t = world();
		const owner = await createUser("owner");
		const server = await azureServer(owner.id);
		expect(await t.gone()).toEqual({ found: 0, gone: 1 });
		const dto = await json<GameServerDto>(
			t.request(owner, "GET", `/api/servers/${server._id}`)
		);
		expect(dto).toMatchObject({
			connectAddress: null,
			hostname: null,
			ipv4: null,
			machineGone: true,
			status: "error",
			statusMessage: MACHINE_GONE_MESSAGE,
		});
		expect(JSON.stringify(dto)).not.toContain("203.0.113.7");
		expect(dto.location).not.toBe("ash");
		// The driver must still know there was one, so nothing recreates it.
		expect((await reload(server)).ipv4).toBe("203.0.113.7");
		// A second look changes nothing.
		expect(await t.gone()).toEqual({ found: 0, gone: 0 });
		expect(
			await ActivityLog.countDocuments({ type: "server.machine_gone" })
		).toBe(1);
	});

	itMongo("leaves the public pages", async () => {
		const t = world();
		const owner = await createUser("owner");
		await azureServer(owner.id, {
			publicStatus: { enabled: true, publicWake: true },
			subdomain: "castle",
		});
		const page = () => t.request(null, "GET", "/api/public/servers/castle");
		expect((await page()).status).toBe(200);
		await t.gone();
		expect((await page()).status).toBe(404);
	});

	itMongo("is unmarked when the machine or its agent is back", async () => {
		const t = world();
		const owner = await createUser("owner");
		const server = await azureServer(owner.id);
		await t.gone();
		expect(
			helloUpdate(
				await reload(server),
				{ agentVersion: "1", hostname: "vm", protocolVersion: 1 } as never,
				{} as never
			)
		).toMatchObject({ machineGoneAt: null });
		expect(await t.found()).toEqual({ found: 1, gone: 0 });
		const back = await reload(server);
		expect(back.machineGoneAt ?? null).toBeNull();
		expect(back.status).toBe("unreachable");
		expect(back.statusMessage ?? null).toBeNull();
	});

	itMongo("is not assumed when the cloud gives no answer", async () => {
		const t = world();
		const owner = await createUser("owner");
		const server = await azureServer(owner.id);
		await t.check(() => Promise.resolve(null));
		await t.check(() => Promise.reject(new Error("429")));
		expect((await reload(server)).machineGoneAt ?? null).toBeNull();
	});

	itMongo("is only looked for where the agent has been away", async () => {
		const t = world();
		const owner = await createUser("owner");
		await Promise.all([
			azureServer(owner.id, { agentConnected: true }),
			azureServer(owner.id, { lastSeenAt: new Date() }),
			azureServer(owner.id, { ipv4: null }),
			azureServer(owner.id, { status: "deleted" }),
			azureServer(owner.id, { status: "provisioning" }),
		]);
		let asked = 0;
		await t.check(() => {
			asked += 1;
			return Promise.resolve(false);
		});
		expect(asked).toBe(0);
	});

	itMongo("a server with a job under way is left to its job", async () => {
		const t = world();
		const owner = await createUser("owner");
		const server = await azureServer(owner.id);
		await ProvisionJob.create({
			action: "wake",
			serverId: server._id,
			status: "queued",
		});
		expect(await t.gone()).toEqual({ found: 0, gone: 0 });
	});

	itMongo("a suspended server stays suspended", async () => {
		const t = world();
		const owner = await createUser("owner");
		const server = await azureServer(owner.id, {
			status: "suspended",
			statusMessage: "Payment failed",
		});
		await t.gone();
		const marked = await reload(server);
		expect(marked.machineGoneAt).toBeInstanceOf(Date);
		expect(marked.status).toBe("suspended");
		expect(marked.statusMessage).toBe("Payment failed");
	});
});

describe("removing the record", () => {
	const remove = (
		t: ReturnType<typeof world>,
		user: Parameters<typeof t.request>[0],
		server: GameServerDoc,
		headers?: Record<string, string>
	) =>
		t.request(user, "DELETE", `/api/servers/${server._id}`, undefined, headers);

	itMongo("an admin sees it marked and removes it for anyone", async () => {
		const t = world();
		const owner = await createUser("owner");
		const ops = await createUser("ops", { email: OPS_EMAIL });
		const server = await azureServer(owner.id);
		await t.gone();
		const fleet = await json<FleetResponse>(
			t.request(ops, "GET", "/api/admin/fleet")
		);
		const row = fleet.agents.find(
			(agent) => agent.serverId === server._id.toString()
		);
		expect(row?.machineGone).toBe(true);
		expect(row?.location).not.toBe("ash");
		expect((await remove(t, ops, server)).status).toBe(200);
		expect(["deleting", "deleted"]).toContain((await reload(server)).status);
	});

	itMongo("an admin cannot remove a server that has its machine", async () => {
		const t = world();
		const owner = await createUser("owner");
		const ops = await createUser("ops", { email: OPS_EMAIL });
		const server = await azureServer(owner.id);
		expect((await remove(t, ops, server)).status).toBe(404);
		expect((await reload(server)).status).toBe("unreachable");
	});

	itMongo("nobody else gets that right, nor an admin's API key", async () => {
		const t = world();
		const owner = await createUser("owner");
		const ops = await createUser("ops", { email: OPS_EMAIL });
		const server = await azureServer(owner.id);
		await t.gone();
		const stranger = await createUser("stranger");
		expect((await remove(t, stranger, server)).status).toBe(404);
		const own = await createGameServer(ops.id);
		const created = await t.request(ops, "POST", "/api/account/api-keys", {
			name: "ops",
			scope: {
				ownerKey: true,
				permissions: [...PERMISSIONS],
				serverIds: [own._id.toString()],
			},
		});
		expect(created.status).toBe(201);
		const { key } = (await created.json()) as CreateApiKeyResponse;
		const response = await remove(t, null, server, {
			authorization: `Bearer ${key}`,
		});
		expect([403, 404]).toContain(response.status);
		expect((await reload(server)).status).toBe("error");
	});
});
