import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [GameServer],
});

describe("server create replay and API key scope (#89 N2)", () => {
	itMongo(
		"a key scoped to some servers gets no server back through an Idempotency-Key replay",
		async () => {
			const { request } = createTestApp();
			const owner = await createUser("replay-owner");
			const server = await createGameServer(owner.id, {
				idempotencyKey: "earlier-create-1",
			});
			const made = await request(owner, "POST", "/api/account/api-keys", {
				name: "ci",
				scope: {
					permissions: ["console.read"],
					serverIds: [server._id.toString()],
				},
			});
			expect(made.status).toBe(201);
			const { key } = (await made.json()) as CreateApiKeyResponse;
			const replay = await request(
				null,
				"POST",
				"/api/servers",
				{
					acceptEula: true,
					gameId: "minecraft-java",
					location: "hel1",
					name: "Via key",
					planId: "ember",
				},
				{
					authorization: `Bearer ${key}`,
					"Idempotency-Key": "earlier-create-1",
				}
			);
			expect(replay.status).toBe(403);
			expect(JSON.stringify(await replay.json())).not.toContain(
				server._id.toString()
			);
		}
	);
});
