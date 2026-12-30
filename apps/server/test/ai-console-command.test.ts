import { describe, expect, test } from "bun:test";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";

import { REDACTED } from "../src/lib/redact";
import { createServerAiTools } from "../src/routes/ai-tools";
import type { AppDeps } from "../src/types";

const SECRET = "generated-rcon-secret";

/** The tools of a CS2 server whose console shows `lines`. */
function toolsFor(lines: string[]) {
	const sent: unknown[] = [];
	const deps = {
		bus: { consoleTail: () => lines },
		hub: {
			call: (_id: string, _method: string, params: unknown) => {
				sent.push(params);
				return Promise.resolve({});
			},
			isConnected: () => false,
		},
		limits: { commands: { take: () => 0 } },
	} as unknown as AppDeps;
	const server = {
		gameId: "cs2",
		variables: new Map([["CS2_RCONPW", SECRET]]),
	} as unknown as GameServerDoc;
	const tools = createServerAiTools(deps, {
		server,
		serverId: "server-1",
		userId: "user-1",
	});
	return { sent, tools };
}

const call = { messages: [], toolCallId: "call-1" } as never;

describe("AI assistant: console output", () => {
	const lines = [`rcon_password = ${SECRET}`, "Server is ready"];
	const shown = [`rcon_password = ${REDACTED}`, "Server is ready"];

	test("a command's output is marked and scrubbed like a console read", async () => {
		const { sent, tools } = toolsFor(lines);
		const ran = await tools.runConsoleCommand.execute?.(
			{ command: "status" } as never,
			call
		);
		const read = await tools.readConsole.execute?.(
			{ lines: 20 } as never,
			call
		);
		expect(sent).toEqual([{ command: "status" }]);
		expect(ran).toMatchObject({
			ok: true,
			recentOutput: shown,
			untrusted: true,
		});
		expect(read).toMatchObject({ lines: shown, untrusted: true });
	});
});
