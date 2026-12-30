import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { AccountExportDto } from "@alchemy/shared/api";

import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ServerMember],
});

const END = "2027-01-01T00:00:00.000Z";
const MEMORY_END = "2027-01-02T00:00:00.000Z";
const SERVERS_END = "2027-01-03T00:00:00.000Z";
const STORAGE_END = "2027-01-04T00:00:00.000Z";

describe("what an account export holds (#221)", () => {
	itMongo("every subscription of a server with its own date", async () => {
		const t = createTestApp();
		const user = await createUser("exporter");
		await createGameServer(user.id, {
			billing: {
				currentPeriodEnd: new Date(END),
				staticIpSubscriptionId: "sub_ip",
				subscriptionId: "sub_plan",
			},
			planAddons: {
				memoryPeriodEnd: new Date(MEMORY_END),
				memorySubscriptionId: "sub_memory",
				serversPeriodEnd: new Date(SERVERS_END),
				serversSubscriptionId: "sub_servers",
			},
			planStorage: {
				periodEnd: new Date(STORAGE_END),
				subscriptionId: "sub_storage",
			},
		});
		// One without any add-on adds nothing.
		await createGameServer(user.id);

		const res = await t.request(user, "GET", "/api/account/export");
		expect(res.status).toBe(200);
		const { billing } = (await res.json()) as AccountExportDto;
		expect(
			billing.subscriptions.map(({ currentPeriodEnd, id }) => [
				id,
				currentPeriodEnd,
			])
		).toEqual([
			["sub_plan", END],
			["sub_ip", END],
			["sub_memory", MEMORY_END],
			["sub_servers", SERVERS_END],
			["sub_storage", STORAGE_END],
		]);
	});

	itMongo("fails when the API keys cannot be read", async () => {
		const t = createTestApp();
		const user = await createUser("unread-keys");
		const keys = spyOn(t.deps.apiKeys, "list").mockImplementationOnce(() =>
			Promise.reject(new Error("mongo blip"))
		);
		try {
			const res = await t.request(user, "GET", "/api/account/export");
			expect(res.status).toBe(500);
		} finally {
			keys.mockRestore();
		}
		const again = await t.request(user, "GET", "/api/account/export");
		expect(again.status).toBe(200);
	});
});
