/**
 * Hidden features on complimentary servers (`src/lib/preview.ts`): with
 * `PREVIEW_FEATURES` their routes work there, and only there.
 */
import { describe, expect, test } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
} from "@alchemy/shared/api";
import { STEAM_RUNNER_ENV } from "@alchemy/shared/game-template-runner";
import { CUSTOM_STEAM_GAME_ID } from "@alchemy/shared/games-custom";

import { parsePreviewFeatures } from "../src/config-preview";
import { billingOrPreview } from "../src/lib/preview";
import { DATABASES_BILLING_NOT_CONNECTED } from "../src/services/databases-billing";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};
const COMPLIMENTARY = {
	createdAt: new Date("2026-12-30T00:00:00Z"),
	createdBy: "ops@example.test",
	provider: "azure",
	region: "eastus",
	size: "Standard_D2als_v6",
};

test("the preview is off unless it is 1", () => {
	expect(parsePreviewFeatures({})).toBe(false);
	expect(parsePreviewFeatures({ PREVIEW_FEATURES: "0" })).toBe(false);
	expect(parsePreviewFeatures({ PREVIEW_FEATURES: "1" })).toBe(true);
	expect(() => parsePreviewFeatures({ PREVIEW_FEATURES: "all" })).toThrow(
		"PREVIEW_FEATURES"
	);
});

const itMongo = registerMongoSuite({
	collections: ["user", "server_database"],
	models: [GameServer],
});

const previewApp = (previewFeatures: boolean) =>
	createTestApp({ config: { customImages: true, previewFeatures } });

const steamServer = (userId: string, fields: Record<string, unknown> = {}) =>
	createGameServer(userId, {
		gameId: CUSTOM_STEAM_GAME_ID,
		variables: {
			[STEAM_RUNNER_ENV.appId]: "232250",
			[STEAM_RUNNER_ENV.launch]: "./srcds_run -game tf",
		},
		...fields,
	});

describe("features in preview", () => {
	itMongo("open for a complimentary server only", async () => {
		const t = previewApp(true);
		const owner = await createUser("preview-owner");
		const free = await steamServer(owner.id, { complimentary: COMPLIMENTARY });
		const paid = await steamServer(owner.id);
		const status = async (id: string, path: string) =>
			(
				await t.request(
					owner,
					"GET",
					`/api/servers/${id}/${path}`,
					undefined,
					CURRENT_CLIENT
				)
			).status;
		const freeId = free._id.toString();
		const paidId = paid._id.toString();
		expect(await status(freeId, "custom-image")).toBe(200);
		expect(await status(paidId, "custom-image")).toBe(404);
		expect(await status(freeId, "databases")).not.toBe(404);
		expect(await status(paidId, "databases")).toBe(404);
		// Not part of the preview, and a released route is untouched.
		expect(await status(freeId, "fastdl")).toBe(404);
		expect(await status(paidId, "steam-updates")).toBe(200);
		const create = await t.request(
			owner,
			"POST",
			"/api/servers/custom-image",
			{ name: "Own image" },
			CURRENT_CLIENT
		);
		expect(create.status).toBe(404);
	});

	itMongo("stay hidden everywhere without the switch", async () => {
		const t = previewApp(false);
		const owner = await createUser("preview-off");
		const free = await steamServer(owner.id, { complimentary: COMPLIMENTARY });
		for (const path of ["custom-image", "databases"]) {
			const response = await t.request(
				owner,
				"GET",
				`/api/servers/${free._id.toString()}/${path}`,
				undefined,
				CURRENT_CLIENT
			);
			expect(response.status).toBe(404);
		}
	});

	itMongo("a complimentary server gets a database, uncharged", async () => {
		const t = previewApp(true);
		const owner = await createUser("preview-database");
		const free = await createGameServer(owner.id, {
			complimentary: COMPLIMENTARY,
		});
		const serverId = free._id.toString();
		const agent = new FakeAgent(t.deps.hub, serverId, {
			features: ["databases"],
			handlers: { "database.create": () => ({ ok: true, simulated: false }) },
		});
		await agent.connect("running");
		const response = await t.request(
			owner,
			"POST",
			`/api/servers/${serverId}/databases`,
			{ engine: "mysql", name: "luckperms" }
		);
		expect(response.status).toBeLessThan(300);
		// Its own real machine, though the platform's driver is the local one.
		const list = await t.request(
			owner,
			"GET",
			`/api/servers/${serverId}/databases`
		);
		expect(await list.json()).toMatchObject({ simulated: false });

		const paid = await createGameServer(owner.id);
		const billing = billingOrPreview(
			t.deps.config,
			DATABASES_BILLING_NOT_CONNECTED
		);
		await expect(
			billing.engineOn({
				addonId: "database-mysql",
				serverId: paid._id.toString(),
				userId: owner.id,
			})
		).rejects.toThrow("not offered");
	});
});
