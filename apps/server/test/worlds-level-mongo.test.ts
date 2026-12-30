import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * Issue #280: after a reset the agent names no active world, as its folder
 * is gone until the next start. The world name in the startup settings stays.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer],
});

/** A stopped server; its agent answers every world call without an active world. */
async function world(level: string) {
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, {
		variables: { LEVEL: level, TYPE: "PAPER" },
	});
	const t = createTestApp();
	const methods: string[] = [];
	spyOn(t.deps.hub, "isConnected").mockImplementation(() => true);
	spyOn(t.deps.hub, "hasFeature").mockImplementation(() => true);
	spyOn(t.deps.hub, "call").mockImplementation(((
		_id: string,
		method: string
	) => {
		methods.push(method);
		return Promise.resolve(
			method === "status.get"
				? { state: "stopped" }
				: { active: null, layout: "java-vanilla", worlds: [] }
		);
	}) as never);
	const post = (action: "import" | "reset", body: Record<string, unknown>) =>
		t.request(owner, "POST", `/api/servers/${server._id}/worlds/${action}`, {
			backup: false,
			...body,
		});
	const levelNow = async () =>
		(await GameServer.findById(server._id).exec())?.variables.get("LEVEL");
	return { levelNow, methods, post };
}

describe("the world name in the startup settings", () => {
	itMongo("stays when that world is reset by its name", async () => {
		const { levelNow, methods, post } = await world("creative");
		expect((await post("reset", { name: "creative" })).status).toBe(200);
		expect(await levelNow()).toBe("creative");
		expect(methods).toContain("world.reset");
		expect(methods).not.toContain("config.apply");
	});

	itMongo("stays when the active world is reset without a name", async () => {
		const { levelNow, post } = await world("creative");
		expect((await post("reset", {})).status).toBe(200);
		expect(await levelNow()).toBe("creative");
	});

	itMongo("stays when a world is only imported", async () => {
		const { levelNow, post } = await world("creative");
		const imported = await post("import", {
			activate: false,
			name: "arena",
			path: "uploads/arena.zip",
		});
		expect(imported.status).toBe(200);
		expect(await levelNow()).toBe("creative");
	});
});
