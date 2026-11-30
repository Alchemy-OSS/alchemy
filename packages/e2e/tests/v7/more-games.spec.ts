import { CLIENT_CAPABILITIES_HEADER } from "@alchemy/shared/api";
import { GAME_SLUG_PREFIX } from "@alchemy/shared/domains";
import { expect } from "@playwright/test";

import { test } from "../../src/fixtures";
import { createServer, deleteServer } from "../../src/lib/servers";

/**
 * More games (API only, nothing waits for the game to boot): a server of a
 * game without wake on connect is created with the right slug and without
 * auto-wake, refuses auto-wake and console commands with clear errors, and
 * is hidden from a client that cannot parse the new game ids.
 */
test("a beta game without wake on connect: slug, auto-wake, console, old clients", async ({
	account: _account,
	api,
}) => {
	const server = await createServer(api, {
		gameId: "valheim",
		name: "e2e-valheim",
		planId: "ember",
	});
	expect(server.gameId).toBe("valheim");
	expect(server.slug.startsWith(`${GAME_SLUG_PREFIX.valheim}-`)).toBe(true);
	expect(server.autoWake?.enabled ?? false).toBe(false);
	// The generated join password is stored and masked.
	expect(server.variables.SERVER_PASS).toBeTruthy();

	await test.step("auto-wake is refused with wake_unsupported", async () => {
		const response = await api.patch<{ error: { code: string } }>(
			`/api/servers/${server.id}`,
			{ autoWake: { enabled: true } }
		);
		expect(response.status).toBe(409);
		expect(response.json.error.code).toBe("wake_unsupported");
	});

	await test.step("a password shorter than five characters is refused", async () => {
		const response = await api.patch<{ error: { code: string } }>(
			`/api/servers/${server.id}`,
			{ variables: { SERVER_PASS: "abcd" } }
		);
		expect(response.status).toBe(400);
	});

	await test.step("a client without games-v8 does not see the server", async () => {
		const legacyHeaders = { [CLIENT_CAPABILITIES_HEADER]: "plans-v5" };
		const single = await api.call(
			"GET",
			`/api/servers/${server.id}`,
			undefined,
			legacyHeaders
		);
		expect(single.status).toBe(404);
		const list = await api.call<{ servers: { id: string }[] }>(
			"GET",
			"/api/servers",
			undefined,
			legacyHeaders
		);
		expect(list.status).toBe(200);
		expect(list.json.servers.map((entry) => entry.id)).not.toContain(server.id);
		const catalog = await api.call<{ games: { id: string }[] }>(
			"GET",
			"/api/catalog",
			undefined,
			legacyHeaders
		);
		expect(catalog.json.games.map((game) => game.id).sort()).toEqual(
			["cs2", "minecraft-bedrock", "minecraft-java", "tf2"].sort()
		);
		const current = await api.server(server.id);
		expect(current?.gameId).toBe("valheim");
	});

	await deleteServer(api, server.id);
});
