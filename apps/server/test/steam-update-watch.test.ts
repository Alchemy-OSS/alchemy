import { afterAll, beforeAll, beforeEach, describe, expect } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { SteamUpdateSettings } from "@alchemy/shared/steam-updates";

import { SteamUpdateChecker } from "../src/services/steam-update-check";
import { noteSteamConsoleLines } from "../src/services/steam-update-signals";
import { SteamUpdateWatch } from "../src/services/steam-update-watch";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/**
 * #93: the watch end to end on MongoDB: a TF2 server whose steam.inf is
 * older than Steam's build gets the detection, the warnings and the
 * update (through "Update now") per policy.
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

const T0 = new Date("2026-12-19T10:00:00.000Z");
const MINUTE = 60_000;

function at(minutes: number): Date {
	return new Date(T0.getTime() + minutes * MINUTE);
}

/** Steam says build 101 is current; anything else is outdated. */
function fakeSteam(): SteamUpdateChecker {
	return new SteamUpdateChecker((url) => {
		const current = url.endsWith("version=101");
		return Promise.resolve(
			Response.json({
				response: current
					? { success: true, up_to_date: true }
					: { required_version: 101, success: true, up_to_date: false },
			})
		);
	});
}

async function connectedTf2(
	steamUpdates: SteamUpdateSettings,
	fields: Record<string, unknown> = {}
) {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, {
		gameId: "tf2",
		steamUpdates,
		...fields,
	});
	const serverId = server._id.toString();
	const files = { build: "100" };
	const agent = new FakeAgent(t.deps.hub, serverId, {
		handlers: {
			"config.apply": () => ({ ok: true }),
			"console.command": () => ({ ok: true }),
			"fs.readText": () => ({
				content: `PatchVersion=${files.build}\nProductName=tf\n`,
				size: 30,
			}),
		},
	});
	await agent.connect("running");
	await GameServer.updateOne(
		{ _id: serverId },
		{ $set: { powerState: "running" } }
	);
	const watch = new SteamUpdateWatch(t.deps, fakeSteam());
	const players = (online: number) =>
		t.deps.bus.setPlayers(serverId, {
			fetchedAt: Date.now(),
			max: 24,
			online,
			players: [],
			source: "a2s",
			supported: true,
		});
	const stored = async () =>
		(await GameServer.findById(serverId).lean())?.steamUpdates ?? null;
	const calls = (method: string) =>
		agent.calls.filter((call) => call.method === method);
	return { agent, calls, files, players, serverId, stored, t, watch };
}

describe("steam update watch (MongoDB)", () => {
	itMongo("immediate: warns on the schedule, then updates once", async () => {
		const { calls, players, stored, watch } = await connectedTf2({
			backInMinutes: 3,
			policy: "immediate",
		});
		players(2);
		await watch.tick(T0);
		const found = await stored();
		expect(found?.detected?.latestVersion).toBe("101");
		expect(found?.detected?.installedVersion).toBe("100");
		expect(found?.installedVersion).toBe("100");
		expect(new Date(found?.scheduledFor ?? 0)).toEqual(at(10));
		expect(calls("console.command").map((c) => c.params)).toEqual([
			{ command: 'say "Server restarts for a game update in 10 min."' },
		]);
		// The same check again (another instance, an API restart): no repeat.
		await watch.tick(T0);
		expect(calls("console.command")).toHaveLength(1);
		await watch.tick(at(9.5));
		expect(calls("console.command").at(-1)?.params).toEqual({
			command:
				'say "Server restarts for a game update in 1 min. Back in about 3 min."',
		});
		expect(calls("config.apply")).toHaveLength(0);
		await watch.tick(at(10));
		const restart = calls("config.apply").at(-1)?.params as {
			restart: boolean;
		};
		expect(restart.restart).toBe(true);
		const after = await stored();
		expect(after?.detected ?? null).toBeNull();
		expect(after?.scheduledFor ?? null).toBeNull();
		expect(new Date(after?.updateRequestedAt ?? 0)).toEqual(at(10));
		expect(after?.lastAutoUpdate?.latestVersion).toBe("101");
		// While the update runs nothing is detected or restarted again.
		await watch.tick(at(16));
		expect(calls("config.apply")).toHaveLength(1);
		expect((await stored())?.detected ?? null).toBeNull();
		const types = (await ActivityLog.find({}).lean()).map((a) => a.type);
		expect(types).toContain("steam_updates.detected");
		expect(types).toContain("steam_updates.auto_requested");
	});

	itMongo("the start that ran it settles and tells the owner", async () => {
		const { agent, files, players, serverId, stored, watch } =
			await connectedTf2({ policy: "when_empty" });
		players(0);
		await watch.tick(T0);
		expect((await stored())?.updateRequestedAt).toBeTruthy();
		files.build = "101";
		await agent.event({ event: "state", state: "stopped" });
		await agent.event({ event: "state", state: "running" });
		expect((await stored())?.updateRequestedAt ?? null).toBeNull();
		const done = await ActivityLog.findOne({ type: "steam_updates.updated" });
		expect(done?.serverId?.toString()).toBe(serverId);
		expect(done?.message).toBe("Game updated to build 101");
		await watch.tick(at(6));
		const after = await stored();
		expect(after?.installedVersion).toBe("101");
		expect(after?.detected ?? null).toBeNull();
	});

	itMongo("when_empty waits for players to leave", async () => {
		const { calls, players, stored, watch } = await connectedTf2({
			policy: "when_empty",
		});
		players(1);
		await watch.tick(T0);
		await watch.tick(at(30));
		expect(calls("config.apply")).toHaveLength(0);
		expect(calls("console.command")).toHaveLength(0);
		expect((await stored())?.scheduledFor ?? null).toBeNull();
		players(0);
		await watch.tick(at(31));
		expect(calls("config.apply")).toHaveLength(1);
	});

	itMongo("manual only records the update", async () => {
		const manual = await connectedTf2({ policy: "manual" });
		manual.players(0);
		await manual.watch.tick(T0);
		expect((await manual.stored())?.detected?.latestVersion).toBe("101");
		expect(manual.calls("config.apply")).toHaveLength(0);
	});

	itMongo("adopted servers are never restarted", async () => {
		const adopted = await connectedTf2(
			{ policy: "immediate" },
			{ adopted: { at: new Date(), unit: "tf2.service" } }
		);
		adopted.players(0);
		await adopted.watch.tick(T0);
		await adopted.watch.tick(at(20));
		expect((await adopted.stored())?.detected?.latestVersion).toBe("101");
		expect(adopted.calls("config.apply")).toHaveLength(0);
		expect(adopted.calls("console.command")).toHaveLength(0);
	});

	itMongo("a current build records the check only", async () => {
		const { files, stored, watch } = await connectedTf2({});
		files.build = "101";
		await watch.tick(T0);
		const view = await stored();
		expect(view?.detected ?? null).toBeNull();
		expect(view?.installedVersion).toBe("101");
		expect(new Date(view?.lastCheckedAt ?? 0)).toEqual(T0);
	});

	itMongo(
		"the console restart line detects without a Steam answer",
		async () => {
			const { files, serverId, stored, watch } = await connectedTf2({
				policy: "manual",
			});
			files.build = "101";
			noteSteamConsoleLines(serverId, ["MasterRequestRestart"], T0);
			await watch.tick(T0);
			const found = await stored();
			expect(found?.detected?.latestVersion).toBe("");
			expect(found?.detected?.installedVersion).toBe("101");
		}
	);
});
