import { afterEach, describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { createAgentHooks } from "../src/tunnel/agent-hooks";
import { TunnelHub } from "../src/tunnel/hub";
import {
	AGENT_SILENT_MESSAGE,
	markIfAway,
	startReturnWatch,
} from "../src/tunnel/offline-watch";
import { createGameServer, createTestApp } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { waitFor } from "./helpers/wait";

/**
 * #193: the wait after a disconnect ended with the API process, so a server
 * whose agent died around a restart stayed "active" for good.
 */

const itMongo = registerMongoSuite({
	models: [GameServer, ProvisionJob, ActivityLog],
});

const OWNER = "user-1";
const LAST_HELLO = new Date("2026-01-01T00:00:00.000Z");
/** Short enough for a test; the watch looks again after each. */
const GRACE_MS = 20;

const agentInfo = (connectedAt = LAST_HELLO) => ({
	buildId: null,
	connectedAt,
	egress: null,
	egressCheckedAt: null,
	features: [],
	hostname: "vm",
	protocolVersion: 1,
	version: "test",
});

/** A server as a crashed API leaves it: its agent still counts as connected. */
const crashLeft = (fields: Record<string, unknown> = {}) =>
	createGameServer(OWNER, {
		agent: agentInfo(),
		agentConnected: true,
		lastSeenAt: LAST_HELLO,
		powerState: "running",
		...fields,
	});

const idOf = (server: GameServerDoc) => server._id.toString();

const reload = async (server: GameServerDoc) =>
	(await GameServer.findById(server._id).exec()) as GameServerDoc;

const isUnreachable = (server: GameServerDoc) => async () =>
	(await reload(server)).status === "unreachable";

const runningJob = (server: GameServerDoc) =>
	ProvisionJob.create({
		action: "redeploy",
		lockedAt: new Date(),
		lockedBy: "test-host:1:x",
		serverId: server._id,
		status: "running",
	});

const endJobs = () =>
	ProvisionJob.updateMany(
		{},
		{ $set: { finishedAt: new Date(), status: "succeeded" } }
	).exec();

/** An API process: its own hub, and a queue that counts how often it is asked. */
function startedApi() {
	const { deps } = createTestApp();
	const { bus, store } = deps;
	const asked = new Map<string, number>();
	const queue = {
		hasPendingJob: (serverId: string) => {
			asked.set(serverId, (asked.get(serverId) ?? 0) + 1);
			return deps.queue.hasPendingJob(serverId);
		},
	};
	let hub: TunnelHub | null = null;
	hub = new TunnelHub(
		createAgentHooks({
			bus,
			getHub: () => hub as TunnelHub,
			queue: queue as unknown as typeof deps.queue,
			store,
			unreachableAfterMs: GRACE_MS,
		})
	);
	return {
		asked: (server: GameServerDoc) => asked.get(idOf(server)) ?? 0,
		bus,
		check: { getHub: () => hub as TunnelHub, queue, store },
		hub,
		watchDeps: { hub, queue, store },
	};
}

const stops: (() => void)[] = [];
const watchReturns = async (
	api: ReturnType<typeof startedApi>,
	graceMs = GRACE_MS
) => {
	stops.push(await startReturnWatch(api.watchDeps, graceMs));
};

afterEach(() => {
	for (const stop of stops.splice(0)) {
		stop();
	}
});

describe("after an API start", () => {
	itMongo("a server whose agent stays away becomes unreachable", async () => {
		const active = await crashLeft();
		const installing = await crashLeft({
			agentConnected: false,
			status: "installing",
		});
		const neverConnected = await createGameServer(OWNER);
		await watchReturns(startedApi());
		for (const server of [active, installing, neverConnected]) {
			await waitFor(isUnreachable(server), { message: "unreachable" });
			const stored = await reload(server);
			expect(stored.statusMessage).toBe(AGENT_SILENT_MESSAGE);
			expect(stored.agentConnected).toBe(false);
			expect(stored.desiredState).toBe("running");
		}
		// When the agent was last heard stays true.
		expect((await reload(active)).lastSeenAt).toEqual(LAST_HELLO);
		// No activity entry: nothing that mails the customer.
		expect(await ActivityLog.countDocuments()).toBe(0);
	});

	itMongo("a server whose agent returns in time is never marked", async () => {
		const api = startedApi();
		const healthy = await crashLeft();
		const dead = await crashLeft();
		const statuses: string[] = [];
		api.bus.subscribe(idOf(healthy), (message) => {
			if (message.type === "server") {
				statuses.push(message.server.status);
			}
		});
		await watchReturns(api, 1000);
		await new FakeAgent(api.hub, idOf(healthy)).connect();
		await waitFor(isUnreachable(dead), { message: "the dead server" });
		const stored = await reload(healthy);
		expect(stored.status).toBe("active");
		expect(stored.agentConnected).toBe(true);
		expect(statuses).toContain("active");
		expect(statuses).not.toContain("unreachable");
	});

	itMongo("an agent that returns late shows running again", async () => {
		const api = startedApi();
		const server = await crashLeft();
		await watchReturns(api);
		await waitFor(isUnreachable(server), { message: "unreachable" });
		await new FakeAgent(api.hub, idOf(server)).connect();
		const stored = await reload(server);
		expect(stored.status).toBe("active");
		expect(stored.statusMessage).toBeNull();
		expect(stored.agentConnected).toBe(true);
	});

	itMongo("a server with a pending job is marked only after it", async () => {
		const api = startedApi();
		const server = await crashLeft();
		await runningJob(server);
		await watchReturns(api);
		await waitFor(() => api.asked(server) >= 3, { message: "three looks" });
		expect((await reload(server)).status).toBe("active");
		await endJobs();
		await waitFor(isUnreachable(server), { message: "unreachable" });
	});

	itMongo("a stopped watch marks nothing", async () => {
		const api = startedApi();
		const server = await crashLeft();
		const stop = await startReturnWatch(api.watchDeps, GRACE_MS);
		stop();
		// A second, longer wait shows that the first one would have ended.
		const other = await crashLeft();
		const hub = { isConnected: (id: string) => id === idOf(server) };
		stops.push(
			await startReturnWatch({ ...api.watchDeps, hub }, GRACE_MS * 3)
		);
		await waitFor(isUnreachable(other), { message: "the other server" });
		expect(api.asked(server)).toBe(0);
		expect((await reload(server)).status).toBe("active");
	});
});

describe("the check itself", () => {
	itMongo("a hello during the check wins", async () => {
		const api = startedApi();
		const server = await crashLeft();
		// The hello is stored, but its tunnel is not welcomed yet.
		await GameServer.updateOne(
			{ _id: server._id },
			{ $set: { agent: agentInfo(new Date()), agentConnected: true } }
		).exec();
		expect(await markIfAway(api.check, idOf(server), LAST_HELLO)).toBe(
			"settled"
		);
		const stored = await reload(server);
		expect(stored.status).toBe("active");
		expect(stored.agentConnected).toBe(true);
	});

	itMongo("leaves servers alone that have no agent for a reason", async () => {
		const api = startedApi();
		const states = [
			{ desiredState: "running", status: "provisioning" },
			{ desiredState: "running", status: "waking" },
			{ desiredState: "running", status: "error" },
			{ desiredState: "hibernated", status: "active" },
			{ desiredState: "hibernated", status: "hibernating" },
			{ desiredState: "hibernated", status: "hibernated" },
			{ desiredState: "deleted", status: "active" },
		];
		for (const state of states) {
			const server = await crashLeft({ ...state, agentConnected: false });
			expect(await markIfAway(api.check, idOf(server), LAST_HELLO)).toBe(
				"settled"
			);
			// A pending job does not keep such a server waiting.
			await runningJob(server);
			expect(await markIfAway(api.check, idOf(server), LAST_HELLO)).toBe(
				"settled"
			);
			expect((await reload(server)).status).toBe(
				state.status as GameServerDoc["status"]
			);
		}
	});
});

describe("after a normal disconnect", () => {
	itMongo("the same check marks the server, after its job", async () => {
		const api = startedApi();
		const server = await crashLeft();
		await new FakeAgent(api.hub, idOf(server)).connect();
		await runningJob(server);
		api.hub.disconnect(idOf(server), "test");
		await waitFor(() => api.asked(server) >= 2, { message: "two looks" });
		expect((await reload(server)).status).toBe("active");
		await endJobs();
		await waitFor(isUnreachable(server), { message: "unreachable" });
		const stored = await reload(server);
		expect(stored.statusMessage).toBe(AGENT_SILENT_MESSAGE);
		expect(stored.agentConnected).toBe(false);
	});
});
