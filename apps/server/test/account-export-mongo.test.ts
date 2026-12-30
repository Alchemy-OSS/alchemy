import { describe, expect, spyOn } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { ACCOUNT_EXPORT_ACTIVITY_MAX } from "@alchemy/shared/account-export";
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
				closingSubscriptionIds: ["sub_closing"],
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
			["sub_closing", null],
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

describe("an export with more activity than it can hold (#222)", () => {
	itMongo("keeps the newest and says that it left some out", async () => {
		const t = createTestApp();
		const user = await createUser("busy-exporter");
		const newest = Date.now();
		const entry = (index: number) => ({
			createdAt: new Date(newest - index * 1000),
			message: `entry ${index}`,
			metadata: {},
			serverId: null,
			type: "account.sign_in",
			userId: user.id,
		});
		const load = async () => {
			const res = await t.request(user, "GET", "/api/account/export");
			expect(res.status).toBe(200);
			return (await res.json()) as AccountExportDto;
		};
		await ActivityLog.insertMany(
			Array.from({ length: ACCOUNT_EXPORT_ACTIVITY_MAX }, (_, i) => entry(i))
		);
		const full = await load();
		expect(full.activity).toHaveLength(ACCOUNT_EXPORT_ACTIVITY_MAX);
		expect(full.activityTruncated).toBe(false);

		await ActivityLog.create(entry(ACCOUNT_EXPORT_ACTIVITY_MAX));
		const cut = await load();
		expect(cut.activity).toHaveLength(ACCOUNT_EXPORT_ACTIVITY_MAX);
		expect(cut.activity[0]?.message).toBe("entry 0");
		expect(cut.activity.at(-1)?.message).toBe(
			`entry ${ACCOUNT_EXPORT_ACTIVITY_MAX - 1}`
		);
		expect(cut.activityTruncated).toBe(true);
	});
});
