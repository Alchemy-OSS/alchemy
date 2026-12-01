import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import type {
	SteamUpdateSettings,
	SteamUpdatesDto,
} from "@alchemy/shared/steam-updates";

import { ApiHttpError } from "../src/lib/errors";
import { buildRuntimeConfig } from "../src/lib/runtime-config";
import {
	changeSteamSettings,
	requestSteamUpdate,
	type SteamUpdateDeps,
	settleSteamUpdate,
	steamUpdateStep,
	steamUpdatesFor,
} from "../src/services/steam-updates";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * Parity gap 23: Steam game updates. Unit cases cover the refusals (no
 * write happens); MongoDB cases run "Update now", the settle on the next
 * "running" and the settings change end to end through the routes and a
 * scripted agent.
 */

let mongo: TestMongo | null = null;
const itMongo = mongoTest(() => mongo);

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
		await Promise.all([GameServer.deleteMany({}), ActivityLog.deleteMany({})]);
	}
});

const SERVER_ID = "64f0000000000000000000aa";
const REQUESTED = new Date("2026-12-01T10:00:00.000Z");

/** A server document stand-in for the cases that must not touch the store. */
function fakeServer(fields: Record<string, unknown>): GameServerDoc {
	return {
		_id: { toString: () => SERVER_ID },
		desiredState: "running",
		powerState: "running",
		steamUpdates: null,
		suspendedAt: null,
		...fields,
	} as unknown as GameServerDoc;
}

/** Deps whose every use fails the test: the refusal paths never write. */
function untouchedDeps(): SteamUpdateDeps {
	const fail = (): never => {
		throw new Error("must not be called");
	};
	return {
		bus: { publish: fail },
		config: { runtimeSecret: "secret" },
		hub: { call: fail, featuresOf: fail, isConnected: fail },
		store: { update: fail },
	};
}

async function rejection(promise: Promise<unknown>): Promise<ApiHttpError> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof ApiHttpError) {
			return error;
		}
		throw error;
	}
	throw new Error("expected a rejection");
}

function cs2Config(steamUpdates: SteamUpdateSettings | null) {
	return buildRuntimeConfig(
		{
			_id: { toString: () => SERVER_ID },
			desiredState: "running",
			gameId: "cs2",
			localPort: null,
			planId: "ember",
			steamUpdates,
			variables: new Map(),
		},
		{ secret: "platform-secret" }
	);
}

describe("runtime config", () => {
	test("a pending CS2 update checks files and a beta branch is passed on", () => {
		const { env } = cs2Config({
			branch: "beta",
			updateRequestedAt: REQUESTED,
		});
		expect(env.STEAMAPPVALIDATE).toBe("1");
		expect(env.STEAMAPPVERSION).toBe("beta");
	});

	test("a server that never used the controls keeps the image defaults", () => {
		const { env } = cs2Config(null);
		expect(env.STEAMAPPVALIDATE).toBeUndefined();
		expect(env.STEAMAPPVERSION).toBeUndefined();
	});
});

describe("refusals", () => {
	test("a game without Steam controls answers 409 steam_updates_unsupported", async () => {
		const server = fakeServer({ gameId: "minecraft-java" });
		expect(() => steamUpdatesFor(server)).toThrow(ApiHttpError);
		const error = await rejection(requestSteamUpdate(untouchedDeps(), server));
		expect(error.status).toBe(409);
		expect(error.code).toBe("steam_updates_unsupported");
	});

	test("turning off auto update on an image that cannot is a 400 with the reason", async () => {
		const error = await rejection(
			changeSteamSettings(untouchedDeps(), fakeServer({ gameId: "tf2" }), {
				autoUpdate: false,
			})
		);
		expect(error.status).toBe(400);
		expect(error.message).toContain("always updates");
	});

	test("a branch the image does not offer is a 400", async () => {
		const error = await rejection(
			changeSteamSettings(untouchedDeps(), fakeServer({ gameId: "tf2" }), {
				branch: "prerelease",
			})
		);
		expect(error.status).toBe(400);
	});

	test("a suspended server cannot update (402)", async () => {
		const error = await rejection(
			requestSteamUpdate(
				untouchedDeps(),
				fakeServer({ gameId: "cs2", suspendedAt: REQUESTED })
			)
		);
		expect(error.status).toBe(402);
	});

	test("a server being deleted cannot change or update (409)", async () => {
		const deleting = fakeServer({ desiredState: "deleted", gameId: "cs2" });
		expect(
			(await rejection(requestSteamUpdate(untouchedDeps(), deleting))).code
		).toBe("invalid_state");
		expect(
			(
				await rejection(
					changeSteamSettings(untouchedDeps(), deleting, { branch: "beta" })
				)
			).code
		).toBe("invalid_state");
	});

	test("the schedule step fails plainly without its deps", async () => {
		await expect(
			steamUpdateStep(undefined, fakeServer({ gameId: "cs2" }))
		).rejects.toThrow("not available");
	});
});

describe("settle", () => {
	const pending = { updateRequestedAt: REQUESTED };

	test("only a start that reaches running settles a pending update", async () => {
		let writes = 0;
		const deps: SteamUpdateDeps = {
			...untouchedDeps(),
			store: {
				update: () => {
					writes += 1;
					return Promise.resolve(null);
				},
			},
		};
		const cases = [
			{ before: "stopped", state: "starting", steamUpdates: pending },
			{ before: "running", state: "running", steamUpdates: pending },
			{ before: "stopped", state: "running", steamUpdates: null },
		] as const;
		for (const { before, state, steamUpdates } of cases) {
			await settleSteamUpdate(
				deps,
				fakeServer({ gameId: "cs2", powerState: before, steamUpdates }),
				state
			);
		}
		expect(writes).toBe(0);
		await settleSteamUpdate(
			deps,
			fakeServer({
				gameId: "cs2",
				powerState: "starting",
				steamUpdates: pending,
			}),
			"running"
		);
		expect(writes).toBe(1);
	});

	test("a store failure is logged, never thrown into the state handler", async () => {
		const deps: SteamUpdateDeps = {
			...untouchedDeps(),
			store: { update: () => Promise.reject(new Error("db down")) },
		};
		await expect(
			settleSteamUpdate(
				deps,
				fakeServer({
					gameId: "cs2",
					powerState: "starting",
					steamUpdates: pending,
				}),
				"running"
			)
		).resolves.toBeUndefined();
	});
});

function configApplies(agent: FakeAgent) {
	return agent.calls
		.filter((call) => call.method === "config.apply")
		.map(
			(call) => call.params as { config: GameRuntimeConfig; restart: boolean }
		);
}

async function connectedCs2(state = "running") {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, { gameId: "cs2" });
	const serverId = server._id.toString();
	const agent = new FakeAgent(t.deps.hub, serverId, {
		handlers: { "config.apply": () => ({ ok: true }) },
	});
	await agent.connect(state);
	return {
		agent,
		base: `/api/servers/${serverId}/steam-updates`,
		owner,
		serverId,
		t,
	};
}

describe("update now (MongoDB)", () => {
	itMongo(
		"restarts a running CS2 game with a file check, then settles",
		async () => {
			const { agent, base, owner, serverId, t } = await connectedCs2();
			const response = await t.request(owner, "POST", `${base}/update`);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				restarting: true,
				validates: true,
			});
			const [restart] = configApplies(agent);
			expect(restart?.restart).toBe(true);
			expect(restart?.config.env.STEAMAPPVALIDATE).toBe("1");
			const view = (await (
				await t.request(owner, "GET", base)
			).json()) as SteamUpdatesDto;
			expect(view.updatePending).toBe(true);

			await agent.event({ event: "state", state: "stopped" });
			await agent.event({ event: "state", state: "running" });
			const stored = await GameServer.findById(serverId).lean();
			expect(stored?.steamUpdates?.updateRequestedAt ?? null).toBeNull();
			const settled = configApplies(agent).at(-1);
			expect(settled?.restart).toBe(false);
			expect(settled?.config.env.STEAMAPPVALIDATE).toBeUndefined();
			const activity = await ActivityLog.findOne({
				type: "steam_updates.requested",
			}).lean();
			expect(activity?.serverId?.toString()).toBe(serverId);
		}
	);

	itMongo("a stopped game keeps the update for its next start", async () => {
		const { agent, base, owner, t } = await connectedCs2("stopped");
		const response = await t.request(owner, "POST", `${base}/update`);
		expect(await response.json()).toEqual({
			restarting: false,
			validates: true,
		});
		const [stored] = configApplies(agent);
		expect(stored?.restart).toBe(false);
		expect(stored?.config.env.STEAMAPPVALIDATE).toBe("1");
	});

	itMongo("an asleep server updates on its next wake", async () => {
		const t = createTestApp();
		const owner = await createUser("owner");
		const server = await createGameServer(owner.id, {
			desiredState: "hibernated",
			gameId: "tf2",
			status: "hibernated",
		});
		const response = await t.request(
			owner,
			"POST",
			`/api/servers/${server._id.toString()}/steam-updates/update`
		);
		expect(await response.json()).toEqual({
			restarting: false,
			validates: false,
		});
		const stored = await GameServer.findById(server._id).lean();
		expect(stored?.steamUpdates?.updateRequestedAt).toBeInstanceOf(Date);
	});

	itMongo("a newer request is not cleared by an older start", async () => {
		const { serverId, t } = await connectedCs2();
		const doc = await GameServer.findById(serverId);
		if (!doc) {
			throw new Error("server missing");
		}
		await requestSteamUpdate(t.deps, doc, REQUESTED);
		const before = await GameServer.findById(serverId);
		const newer = new Date(REQUESTED.getTime() + 60_000);
		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { "steamUpdates.updateRequestedAt": newer } }
		);
		if (!before) {
			throw new Error("server missing");
		}
		await settleSteamUpdate(
			t.deps,
			Object.assign(before, { powerState: "starting" }),
			"running"
		);
		const stored = await GameServer.findById(serverId).lean();
		expect(stored?.steamUpdates?.updateRequestedAt).toEqual(newer);
	});

	itMongo("the schedule step requests the update like the button", async () => {
		const { serverId, t } = await connectedCs2();
		const doc = await GameServer.findById(serverId);
		if (!doc) {
			throw new Error("server missing");
		}
		expect(await steamUpdateStep(t.deps, doc)).toBe(
			"restarting the game to update it"
		);
	});
});

describe("settings (MongoDB)", () => {
	itMongo(
		"stores the beta branch and gives the agent the new config without a restart",
		async () => {
			const { agent, base, owner, serverId, t } = await connectedCs2();
			const response = await t.request(owner, "PATCH", base, {
				branch: "beta",
			});
			expect(response.status).toBe(200);
			const body = (await response.json()) as SteamUpdatesDto;
			expect(body.settings.branch).toBe("beta");
			const [applied] = configApplies(agent);
			expect(applied?.restart).toBe(false);
			expect(applied?.config.env.STEAMAPPVERSION).toBe("beta");
			const stored = await GameServer.findById(serverId).lean();
			expect(stored?.steamUpdates?.branch).toBe("beta");
		}
	);

	itMongo("rejects an empty change and a shell-breaking branch", async () => {
		const { base, owner, t } = await connectedCs2();
		expect((await t.request(owner, "PATCH", base, {})).status).toBe(400);
		expect(
			(await t.request(owner, "PATCH", base, { branch: "x; reboot" })).status
		).toBe(400);
	});
});
