import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { ActivityEntryDto } from "@alchemy/shared/api";
import type { Permission } from "@alchemy/shared/permissions";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * What a member of a server reads over plain requests: the live stats
 * without View console (#289), and who ran a console command (#287).
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerMember],
});

async function world() {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id, { powerState: "running" });
	const serverId = server._id.toString();
	const path = `/api/servers/${serverId}`;
	return {
		member: async (name: string, permissions: Permission[]) => {
			const user = await createUser(name);
			await ServerMember.create({
				invitedBy: owner.id,
				permissions,
				serverId: server._id,
				userId: user.id,
			});
			return user;
		},
		owner,
		path,
		serverId,
		t,
	};
}

describe("a member without View console", () => {
	itMongo("reads the live stats, a stranger does not", async () => {
		const { member, path, t } = await world();
		const files = await member("files", ["files.read"]);
		const answer = await t.request(files, "GET", `${path}/stats`);
		expect(answer.status).toBe(200);
		expect(await answer.json()).toMatchObject({ state: "running" });
		const output = await t.request(files, "GET", `${path}/console`);
		expect(output.status).toBe(403);
		const stranger = await createUser("stranger");
		const refused = await t.request(stranger, "GET", `${path}/stats`);
		expect(refused.status).toBe(404);
	});

	itMongo("sees that a command was run, not which one", async () => {
		const { member, owner, path, serverId, t } = await world();
		const agent = new FakeAgent(t.deps.hub, serverId, {
			handlers: { "console.command": () => ({ ok: true }) },
		});
		await agent.connect();
		const sent = await t.request(owner, "POST", `${path}/command`, {
			command: "say hello",
		});
		expect(sent.status).toBe(200);
		const messages = async (viewer: typeof owner) => {
			const answer = await t.request(viewer, "GET", `${path}/activity`);
			const { activity } = (await answer.json()) as {
				activity: ActivityEntryDto[];
			};
			return activity
				.filter((entry) => entry.type === "console.command")
				.map((entry) => entry.message);
		};
		const shown = ["Ran a console command: say hello"];
		expect(await messages(owner)).toEqual(shown);
		const reader = await member("reader", ["console.read"]);
		expect(await messages(reader)).toEqual(shown);
		const files = await member("files", ["files.read"]);
		expect(await messages(files)).toEqual(["Ran a console command"]);
	});
});
