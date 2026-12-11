/**
 * GET /api/servers/:id/players for the `generic` games: a game without a
 * player list (Palworld, Satisfactory, Terraria) never reaches the agent,
 * and a Rust, Valheim or Project Zomboid server whose agent predates the A2S
 * lists gets 409 `agent_outdated` instead of an empty list. Model calls are
 * stubbed, as in effect/routes-parity.test.ts. Requests come from a current
 * client: an older one gets 404 for these games (`assertServerVisible`).
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	type Mock,
	spyOn,
	test,
} from "bun:test";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
} from "@alchemy/shared/api";
import mongoose from "mongoose";

import { createTestApp, type TestUser } from "./helpers/app";

const SERVER_ID = "507f1f77bcf86cd799439011";
const BASE = `/api/servers/${SERVER_ID}/players`;
const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};

const owner: TestUser = {
	email: "owner@example.test",
	emailVerified: true,
	id: "user-owner",
	name: "owner",
};

/** GET the players as a current client. */
const getPlayers = (request: ReturnType<typeof createTestApp>["request"]) =>
	request(owner, "GET", BASE, undefined, CURRENT_CLIENT);

function query<T>(value: T) {
	const chain = {
		exec: () => Promise.resolve(value),
		lean: () => chain,
		select: () => chain,
		sort: () => chain,
	};
	return chain;
}

let gameId = "rust";
const mocks: Mock<(...args: never[]) => unknown>[] = [];

function stub<T extends object>(
	target: T,
	key: keyof T & string,
	impl: (...args: never[]) => unknown
) {
	const mock = spyOn(target, key as never).mockImplementation(
		impl as never
	) as unknown as Mock<(...args: never[]) => unknown>;
	mocks.push(mock);
	return mock;
}

const SNAPSHOT = {
	fetchedAt: 1,
	max: 50,
	online: 1,
	players: [{ name: "Ragnar" }],
	source: "a2s",
	supported: true,
};

beforeAll(() => {
	mongoose.set("bufferCommands", false);
});

afterAll(() => {
	mongoose.set("bufferCommands", true);
});

beforeEach(() => {
	gameId = "rust";
	stub(AccountDeletion, "exists", () => query(null));
	stub(GameServer, "findById", (id: string) =>
		query(
			String(id) === SERVER_ID
				? {
						_id: { toString: () => SERVER_ID },
						desiredState: "running",
						gameId,
						name: "Test server",
						planId: "ember",
						status: "active",
						userId: owner.id,
					}
				: null
		)
	);
	stub(ServerMember, "findOne", () => query(null));
});

afterEach(() => {
	for (const mock of mocks.splice(0)) {
		mock.mockRestore();
	}
});

describe("players of generic games", () => {
	test("an A2S game lists players once its agent has players-a2s", async () => {
		const { deps, request } = createTestApp();
		stub(deps.hub, "isConnected", () => true);
		const features = new Set(["players"]);
		stub(deps.hub, "hasFeature", (_id: string, feature: string) =>
			features.has(feature)
		);
		const call = stub(deps.hub, "call", () => Promise.resolve(SNAPSHOT));

		const outdated = await getPlayers(request);
		expect(outdated.status).toBe(409);
		expect(await outdated.json()).toMatchObject({
			error: { code: "agent_outdated", details: { feature: "players-a2s" } },
		});
		expect(call).not.toHaveBeenCalled();

		features.add("players-a2s");
		const listed = await getPlayers(request);
		expect(listed.status).toBe(200);
		expect(await listed.json()).toMatchObject({
			players: [{ name: "Ragnar" }],
			supported: true,
		});
		expect(call).toHaveBeenCalledTimes(1);
	});

	test("a game without a player list never asks the agent", async () => {
		const { deps, request } = createTestApp();
		stub(deps.hub, "isConnected", () => true);
		stub(deps.hub, "hasFeature", () => true);
		const call = stub(deps.hub, "call", () => Promise.resolve(SNAPSHOT));
		for (const id of ["palworld", "satisfactory", "terraria"]) {
			gameId = id;
			const response = await getPlayers(request);
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				players: [],
				supported: false,
			});
		}
		expect(call).not.toHaveBeenCalled();
	});

	test("a Source game needs no players-a2s", async () => {
		const { deps, request } = createTestApp();
		gameId = "tf2";
		stub(deps.hub, "isConnected", () => true);
		stub(
			deps.hub,
			"hasFeature",
			(_id: string, feature: string) => feature === "players"
		);
		stub(deps.hub, "call", () => Promise.resolve(SNAPSHOT));
		const response = await getPlayers(request);
		expect(response.status).toBe(200);
	});
});
