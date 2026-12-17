import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { fillGeneratedSecrets } from "@alchemy/db/variables";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
	type GameServerDto,
} from "@alchemy/shared/api";
import { GAMES } from "@alchemy/shared/games";

import { suspendServer } from "../src/billing/suspension";
import { stopUnpaidServers } from "../src/billing/unpaid-plan";
import { ADOPTED_JOB_REASON, ADOPTED_SERVER_CODE } from "../src/lib/adopted";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import { checkMachines } from "../src/services/machine-gone";
import { requestServerDeletion } from "../src/services/server-delete";
import { createAgentHooks } from "../src/tunnel/agent-hooks";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { billedApp } from "./helpers/unpaid-plan-world";

/**
 * #55: an adopted server (a machine Alchemy did not create) is never billed,
 * suspended, put to sleep, deleted or given a provisioning job.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [GameServer, ProvisionJob, ActivityLog],
});

const SECRET = "s".repeat(32);
/** A client that parses every game (TF2 is hidden from older clients). */
const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};
const LONG_AGO = new Date(Date.now() - 7 * 24 * 60 * 60_000);
const ADOPTION = {
	at: new Date(),
	by: "ops@example.test",
	fileOwner: "1001:1001",
	unit: "tf2.service",
};

/** A hand-installed TF2 machine, its agent gone for a week. */
const adoptedServer = (userId: string, fields: Record<string, unknown> = {}) =>
	createGameServer(userId, {
		adopted: ADOPTION,
		agentConnected: false,
		autoHibernate: { enabled: true, idleMinutes: 5 },
		autoWake: { enabled: false },
		gameId: "tf2",
		hostname: "203.0.113.20",
		ipv4: "203.0.113.20",
		lastSeenAt: LONG_AGO,
		planId: GAMES.tf2.recommendedPlan,
		staticIp: false,
		variables: fillGeneratedSecrets(GAMES.tf2, {}).variables,
		...fields,
	});

const reload = async (server: GameServerDoc) =>
	(await GameServer.findById(server._id).exec()) as GameServerDoc;

const jobsOf = (server: GameServerDoc) =>
	ProvisionJob.countDocuments({ serverId: server._id }).exec();

describe("adopted servers", () => {
	itMongo("show as adopted in the API", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id);
		const response = await t.request(
			owner,
			"GET",
			`/api/servers/${server._id}`,
			undefined,
			CURRENT_CLIENT
		);
		expect(response.status).toBe(200);
		const dto = (await response.json()) as GameServerDto;
		expect(dto.adopted).toBe(true);
	});

	itMongo("refuse every provisioning job", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id);
		for (const action of ["deploy", "hibernate", "destroy"] as const) {
			await expect(
				t.deps.queue.enqueue(server._id.toString(), action)
			).rejects.toMatchObject({ code: ADOPTED_SERVER_CODE, status: 409 });
		}
		expect(await jobsOf(server)).toBe(0);
	});

	itMongo("have a claimed job canceled before it runs", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id);
		// Stored some other way (an old record, another instance).
		const job = await ProvisionJob.create({
			action: "deploy",
			serverId: server._id,
			status: "running",
		});
		expect(await t.deps.queue.holdBack(job)).toBe(true);
		const stored = await ProvisionJob.findById(job._id).lean().exec();
		expect(stored?.status).toBe("canceled");
		expect(stored?.error).toBe(ADOPTED_JOB_REASON);
	});

	itMongo("cannot be deleted, so nothing is destroyed", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id);
		await expect(
			requestServerDeletion(t.deps, server, owner.id)
		).rejects.toMatchObject({ code: ADOPTED_SERVER_CODE, status: 409 });
		const response = await t.request(
			owner,
			"DELETE",
			`/api/servers/${server._id}`,
			undefined,
			CURRENT_CLIENT
		);
		expect(response.status).toBe(409);
		const stored = await reload(server);
		expect(stored.status).toBe("active");
		expect(stored.desiredState).toBe("running");
		expect(await jobsOf(server)).toBe(0);
	});

	itMongo("are never suspended", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id);
		await suspendServer(t.deps, server, {
			paymentFailed: true,
			reason: "Payment failed",
			subscriptionId: null,
		});
		const stored = await reload(server);
		expect(stored.status).toBe("active");
		expect(stored.suspendedAt ?? null).toBeNull();
		expect(await jobsOf(server)).toBe(0);
	});

	itMongo("are not stopped as unpaid", async () => {
		const t = billedApp();
		const owner = await createUser("owner");
		const adopted = await adoptedServer(owner.id);
		await createGameServer(owner.id, {
			desiredState: "hibernated",
			status: "hibernated",
		});
		// Only the ordinary free server is stopped.
		expect(await stopUnpaidServers(t.deps)).toBe(1);
		const stored = await reload(adopted);
		expect(stored.billing.mode).toBe("free");
		expect(stored.status).toBe("active");
		expect(stored.suspendedAt ?? null).toBeNull();
		expect(await jobsOf(adopted)).toBe(0);
	});

	itMongo("are never marked as a machine gone", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await adoptedServer(owner.id, { status: "unreachable" });
		let asked = 0;
		const result = await checkMachines({
			...t.deps,
			driver: {
				machineExists: () => {
					asked += 1;
					return Promise.resolve(false);
				},
			},
		});
		expect(result).toEqual({ found: 0, gone: 0 });
		expect(asked).toBe(0);
		expect((await reload(server)).ipv4).toBe("203.0.113.20");
	});

	itMongo("do not go to sleep when idle", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const adopted = await adoptedServer(owner.id);
		const ordinary = await createGameServer(owner.id, {
			autoHibernate: { enabled: true, idleMinutes: 5 },
		});
		const hooks = createAgentHooks({
			bus: t.deps.bus,
			getHub: () => t.deps.hub,
			queue: t.deps.queue,
			store: t.deps.store,
		});
		const idle = { event: "idle", idleSeconds: 60 * 60 } as const;
		await hooks.onEvent(adopted._id.toString(), idle);
		await hooks.onEvent(ordinary._id.toString(), idle);
		expect((await reload(adopted)).desiredState).toBe("running");
		expect(await jobsOf(adopted)).toBe(0);
		// The same event puts an ordinary server to sleep.
		expect((await reload(ordinary)).desiredState).toBe("hibernated");
		expect(await jobsOf(ordinary)).toBe(1);
	});

	itMongo("leave start and stop to systemd, keep the file owner", async () => {
		const owner = await createUser("owner");
		const adopted = await adoptedServer(owner.id);
		const ordinary = await adoptedServer(owner.id, { adopted: null });
		const config = buildRuntimeConfig(adopted, { secret: SECRET });
		expect(config).toMatchObject({
			autoStart: false,
			fileOwner: "1001:1001",
			startedPattern: "",
			stopCommand: "",
		});
		const usual = buildRuntimeConfig(ordinary, { secret: SECRET });
		expect(usual).toMatchObject({
			autoStart: true,
			fileOwner: GAMES.tf2.fileOwner,
			startedPattern: GAMES.tf2.startedPattern,
			stopCommand: GAMES.tf2.stopCommand,
		});
	});
});
