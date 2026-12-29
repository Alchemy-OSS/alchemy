import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { BackupRecord } from "@alchemy/db/models/backup-record.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import {
	CLIENT_CAPABILITIES,
	CLIENT_CAPABILITIES_HEADER,
} from "@alchemy/shared/api";
import { GAMES } from "@alchemy/shared/games";

import {
	adoptedAndOrdinary,
	createAdoptedServer,
	idOf,
	storedServer,
} from "./helpers/adopted";
import { createTestApp, createUser } from "./helpers/app";
import { FakeAgent } from "./helpers/fake-agent";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * #55: what an operator does by hand on an adopted server still works. The
 * API hands it to the agent on the machine and queues no provisioning job.
 */

const itMongo = registerMongoSuite({
	collections: ["user"],
	models: [ActivityLog, BackupRecord, GameServer, ProvisionJob],
});

/** A client that parses every game (TF2 is hidden from older clients). */
const CURRENT_CLIENT = {
	[CLIENT_CAPABILITIES_HEADER]: CLIENT_CAPABILITIES.join(","),
};

const ok = () => ({ ok: true });

const world = async () => {
	const t = createTestApp();
	const owner = await createUser("owner");
	const server = await createAdoptedServer(owner.id, {
		gameId: "tf2",
		planId: GAMES.tf2.recommendedPlan,
		staticIp: false,
	});
	const agent = new FakeAgent(t.deps.hub, idOf(server), {
		handlers: {
			"backup.create": (params) => ({
				createdAt: new Date().toISOString(),
				id: "backup-1",
				name: (params as { name: string }).name,
				sizeBytes: 1024,
				status: "ready",
			}),
			"console.command": ok,
			"fs.writeText": ok,
			"power.restart": ok,
		},
	});
	await agent.connect("running");
	return {
		agent,
		request: (method: string, path: string, body: unknown) =>
			t.request(
				owner,
				method,
				`/api/servers/${idOf(server)}${path}`,
				body,
				CURRENT_CLIENT
			),
		server,
	};
};

describe("an operator controls an adopted server", () => {
	for (const [name, method, path, body, status, call] of [
		[
			"a console command",
			"POST",
			"/command",
			{ command: "status" },
			200,
			{ method: "console.command", params: { command: "status" } },
		],
		[
			"a file edit",
			"PUT",
			"/files/content",
			{ content: "hostname test\n", path: "cfg/server.cfg" },
			200,
			{
				method: "fs.writeText",
				params: { content: "hostname test\n", path: "cfg/server.cfg" },
			},
		],
		[
			"a restart",
			"POST",
			"/power",
			{ action: "restart" },
			200,
			{ method: "power.restart", params: {} },
		],
		[
			"a backup",
			"POST",
			"/backups",
			{ name: "before the change" },
			201,
			{ method: "backup.create", params: { name: "before the change" } },
		],
	] as const) {
		itMongo(`${name} goes to its agent, with no job`, async () => {
			const { agent, request, server } = await world();
			const response = await request(method, path, body);
			expect(response.status).toBe(status);
			expect(agent.calls).toContainEqual(call);
			expect(await ProvisionJob.countDocuments()).toBe(0);
			const stored = await storedServer(server);
			expect(stored.status).toBe("active");
			expect(stored.desiredState).toBe("running");
		});
	}
});

describe("an adopted server while starts are paused", () => {
	for (const [action, state] of [
		["restart", "running"],
		["start", "stopped"],
	] as const) {
		itMongo(`a ${action} works, an ordinary one's is refused`, async () => {
			const t = createTestApp({ config: { startsPaused: true } });
			const owner = await createUser("owner");
			const { adopted, ordinary } = await adoptedAndOrdinary(owner.id, {
				desiredState: state,
				gameId: "tf2",
				planId: GAMES.tf2.recommendedPlan,
			});
			const answers: number[] = [];
			const sent: boolean[] = [];
			for (const server of [adopted, ordinary]) {
				const agent = new FakeAgent(t.deps.hub, idOf(server), {
					handlers: { [`power.${action}`]: ok },
				});
				await agent.connect(state);
				const response = await t.request(
					owner,
					"POST",
					`/api/servers/${idOf(server)}/power`,
					{ action },
					CURRENT_CLIENT
				);
				answers.push(response.status);
				sent.push(
					agent.calls.some((call) => call.method === `power.${action}`)
				);
			}
			expect(answers).toEqual([200, 503]);
			expect(sent).toEqual([true, false]);
			expect(await ProvisionJob.countDocuments()).toBe(0);
		});
	}
});
