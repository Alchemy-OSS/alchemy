/**
 * Community games stay off real VMs (B5 game templates port).
 *
 * The ten community templates of eng/game-templates wait for the server
 * gate, the launch line rules and the steam runner image (Security run).
 * Until those land, no community game is registered on main, so none can
 * be created, listed in the catalog or started on a real provisioner
 * driver. These tests prove that through the real catalog, the real create
 * route on the `alchemy` driver and the runtime config every start sends.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { CreateServerInputSchema } from "@alchemy/shared/api";
import { isCommunityGame, OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { GAME_LIST, type GameId } from "@alchemy/shared/games";

import { buildRuntimeConfig } from "../src/lib/runtime-config";
import { buildCatalog } from "../src/routes/catalog";
import { createTestApp, createUser } from "./helpers/app";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

/** Ids of the community templates on eng/game-templates (b71934f). */
const COMMUNITY_TEMPLATE_IDS = [
	"7dtd",
	"barotrauma",
	"black-mesa",
	"css",
	"dods",
	"fof",
	"hl2dm",
	"l4d",
	"nmrih",
	"unturned",
] as const;

const createBody = (gameId: string) => ({
	acceptEula: true,
	gameId,
	location: "fsn1",
	name: "Community",
	planId: "spark",
});

describe("community games stay off real VMs", () => {
	test("the registry holds no community game", () => {
		expect(GAME_LIST.filter((game) => isCommunityGame(game))).toEqual([]);
		expect(OFFERED_GAME_LIST).toEqual(GAME_LIST);
		const ids = new Set<string>(GAME_LIST.map((game) => game.id));
		for (const id of COMMUNITY_TEMPLATE_IDS) {
			expect(ids.has(id)).toBe(false);
		}
	});

	test("the catalog lists no community game and no template id", () => {
		const catalog = buildCatalog("disabled");
		expect(catalog.games.some((game) => isCommunityGame(game))).toBe(false);
		const listed = new Set<string>([
			...catalog.games.map((game) => game.id),
			...catalog.plans.flatMap((plan) => plan.supportedGames),
		]);
		for (const id of COMMUNITY_TEMPLATE_IDS) {
			expect(listed.has(id)).toBe(false);
		}
	});

	test("the create input refuses every template id", () => {
		for (const id of COMMUNITY_TEMPLATE_IDS) {
			const parsed = CreateServerInputSchema.safeParse(createBody(id));
			expect(parsed.success).toBe(false);
			expect(
				parsed.error?.issues.some((issue) => issue.path[0] === "gameId")
			).toBe(true);
		}
		expect(
			CreateServerInputSchema.safeParse(createBody("minecraft-java")).success
		).toBe(true);
	});

	test("no runtime config can be built for a template id, so no agent starts one", () => {
		for (const id of COMMUNITY_TEMPLATE_IDS) {
			expect(() =>
				buildRuntimeConfig({
					desiredState: "running",
					gameId: id as GameId,
					localPort: null,
					planId: "spark",
					variables: new Map(),
				})
			).toThrow(`Unknown game "${id}"`);
		}
	});
});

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

const itMongo = mongoTest(() => mongo);

describe("community games and the create route on the alchemy driver", () => {
	itMongo("POST /api/servers refuses every template id with 400", async () => {
		const app = createTestApp({ config: { provisionerDriver: "alchemy" } });
		const owner = await createUser("community-owner");
		for (const id of COMMUNITY_TEMPLATE_IDS) {
			const response = await app.request(
				owner,
				"POST",
				"/api/servers",
				createBody(id)
			);
			expect(response.status).toBe(400);
			// Refused by the game id check, before anything else is looked at.
			expect(JSON.stringify(await response.json())).toContain(
				'"path":"gameId"'
			);
		}
		expect(await GameServer.countDocuments({ userId: owner.id })).toBe(0);
	});
});
