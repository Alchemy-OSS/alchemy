import { describe, expect, test } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";

import { runAsActor } from "../src/lib/actor-context";
import { REDACTED } from "../src/lib/redact";
import { createServerAiTools } from "../src/routes/ai-tools";
import { handleClientFrame } from "../src/routes/socket-command";
import { type SocketCaller, socketActor } from "../src/routes/socket-guards";
import { type ActivityViewer, listActivity } from "../src/services/activity";
import { commandForActivity } from "../src/services/console-activity";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #287: a console command leaves an entry in Activity, whoever sent it. Only
 * people who may read the console read which command it was.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, GameServer, ServerMember],
});

const AI_ENTRY = / AI ran a console command: list$/;

/** A running server whose owner has the console open. */
async function world() {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server = await createGameServer(owner.id);
	const serverId = server._id.toString();
	const agent = new FakeAgent(t.deps.hub, serverId, {
		handlers: { "console.command": () => ({ ok: true }) },
	});
	await agent.connect();
	const caller = {
		keyId: null,
		scope: null,
		sessionId: null,
		user: owner,
	} as unknown as SocketCaller;
	return {
		agent,
		caller,
		owner,
		seenBy: async (viewer: ActivityViewer) =>
			(await listActivity(serverId, 100, viewer)).map(
				({ message, metadata, userId }) => ({ message, metadata, userId })
			),
		send: (command: string) =>
			handleClientFrame(
				t.deps,
				serverId,
				caller,
				JSON.stringify({ command, type: "command" }),
				() => Promise.resolve(true)
			),
		server,
		serverId,
		t,
	};
}

describe("console commands in Activity", () => {
	itMongo("commands sent shortly after each other share an entry", async () => {
		const { owner, seenBy, send } = await world();
		expect(await send("say hello")).toBeNull();
		expect(await send("time set day")).toBeNull();
		expect(await seenBy({ isOwner: true, userId: owner.id })).toEqual([
			{
				message: "Ran 2 console commands: say hello, time set day",
				metadata: { commands: ["say hello", "time set day"] },
				userId: owner.id,
			},
		]);
	});

	itMongo("the owner sees where a command came from", async () => {
		const { caller, owner, send, serverId } = await world();
		const origin = { ip: "203.0.113.7", userAgent: "Panel/1.0" };
		await runAsActor(socketActor(caller, origin), () => send("say hello"));
		const [entry] = await listActivity(serverId, 100, {
			isOwner: true,
			userId: owner.id,
		});
		expect(entry).toMatchObject(origin);
	});

	itMongo("a command after the shared time starts a new entry", async () => {
		const { owner, seenBy, send } = await world();
		await send("say hello");
		await ActivityLog.collection.updateMany(
			{},
			{ $set: { createdAt: new Date(Date.now() - 11 * 60_000) } }
		);
		await send("time set day");
		const seen = await seenBy({ isOwner: true, userId: owner.id });
		expect(seen.map((entry) => entry.message)).toEqual([
			"Ran a console command: time set day",
			"Ran a console command: say hello",
		]);
	});

	itMongo("only readers of the console see which command it was", async () => {
		const { seenBy, send } = await world();
		await send("say hello");
		const member = { isOwner: false, userId: "member" };
		expect(await seenBy(member)).toMatchObject([
			{ message: "Ran a console command", metadata: {} },
		]);
		expect(JSON.stringify(await seenBy(member))).not.toContain("say hello");
		expect(await seenBy({ ...member, readsConsole: true })).toMatchObject([
			{ message: "Ran a console command: say hello" },
		]);
	});

	itMongo("a command of the AI assistant has its own entry", async () => {
		const { agent, owner, seenBy, send, server, serverId, t } = await world();
		await send("say hello");
		const tools = createServerAiTools(t.deps, {
			server,
			serverId,
			userId: owner.id,
		});
		await tools.runConsoleCommand.execute?.(
			{ command: "list" } as never,
			{ messages: [], toolCallId: "call-1" } as never
		);
		expect(agent.calls.map((call) => call.params)).toContainEqual({
			command: "list",
		});
		const seen = await seenBy({ isOwner: true, userId: owner.id });
		expect(seen).toHaveLength(2);
		expect(seen).toContainEqual({
			message: expect.stringMatching(AI_ENTRY),
			metadata: { commands: ["list"], via: "ai" },
			userId: owner.id,
		});
	});

	itMongo("a command that did not reach the game leaves no entry", async () => {
		const { agent, owner, seenBy, send } = await world();
		agent.handlers["console.command"] = () => {
			throw new Error("not running");
		};
		expect(await send("say hello")).toBeString();
		expect(await seenBy({ isOwner: true, userId: owner.id })).toEqual([]);
	});
});

describe("the text of a command in Activity", () => {
	const secret = "generated-rcon-secret";
	for (const [command, stored] of [
		["say hello", "say hello"],
		["  say   hello\n", "say hello"],
		["rcon_password hunter2", `rcon_password ${REDACTED}`],
		["set api-token=hunter2", `set api-token=${REDACTED}`],
		["/login hunter2", `/login ${REDACTED}`],
		[`say ${secret} now`, `say ${REDACTED} now`],
	] as const) {
		test(`${JSON.stringify(command)} is stored without secrets`, () => {
			expect(commandForActivity(command, [secret])).toBe(stored);
		});
	}

	test("a long command is cut", () => {
		expect(commandForActivity("x".repeat(4096), [])).toHaveLength(501);
	});
});
