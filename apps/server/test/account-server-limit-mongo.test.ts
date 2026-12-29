import { describe, expect } from "bun:test";
import { AccountLimit } from "@alchemy/db/models/account-limit.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { AccountServerLimitDto } from "@alchemy/shared/account-limits";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { createGameServer, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import {
	CHECKOUT,
	operator,
	PAID_CREATE,
	PARTNER_PATH,
	partnerWorld,
} from "./helpers/partner-world";

/**
 * #108: an operator raises the server limit of one account, and
 * `GET /api/servers?externalRef=` finds a customer's servers by the
 * platform's own reference, only among the caller's own servers.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [AccountLimit, ActivityLog, GameServer, ProvisionJob, ServerMember],
});

const limitPath = (userId: string) =>
	`/api/admin/accounts/${userId}/server-limit`;
const RAISE = { maxServers: 3, reason: "Sells servers to its customers" };

describe("the server limit of one account", () => {
	itMongo("is raised for that account only, and audited", async () => {
		const w = partnerWorld({ maxServersPerUser: 1 });
		const ops = await operator();
		const other = await createUser("other");
		const { key } = await w.key(ops);
		const create = (externalRef: string) =>
			w.call(key, "POST", PARTNER_PATH, { ...CHECKOUT, externalRef });
		expect((await create("one")).status).toBe(201);
		const full = await create("two");
		expect(full.status).toBe(403);
		expect(full.body.error?.message).toBe("You can have at most 1 servers");

		const raised = await w.t.request(ops, "PUT", limitPath(ops.id), RAISE);
		expect(raised.status).toBe(200);
		expect((await raised.json()) as AccountServerLimitDto).toMatchObject({
			defaultMaxServers: 1,
			maxServers: 3,
			raised: { ...RAISE, updatedBy: ops.id },
			servers: 1,
			userId: ops.id,
		});
		expect((await create("two")).status).toBe(201);
		expect((await create("three")).status).toBe(201);
		expect((await create("four")).status).toBe(403);

		await createGameServer(other.id);
		const refused = await w.t.request(
			other,
			"POST",
			"/api/servers",
			PAID_CREATE
		);
		expect(refused.status).toBe(403);

		const entry = await ActivityLog.findOne({
			type: "account.server_limit_changed",
		}).lean();
		expect(entry).toMatchObject({
			metadata: { accountId: ops.id, maxServers: 3, reason: RAISE.reason },
			userId: ops.id,
		});
	});

	itMongo("goes back to the default", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const owner = await createUser("owner");
		await w.t.request(ops, "PUT", limitPath(owner.id), {
			...RAISE,
			maxServers: 9,
		});
		const cleared = await w.t.request(ops, "DELETE", limitPath(owner.id));
		expect((await cleared.json()) as AccountServerLimitDto).toMatchObject({
			maxServers: 5,
			raised: null,
		});
		expect(await AccountLimit.countDocuments({})).toBe(0);
	});

	itMongo("a stored limit never lowers the default", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const answer = await w.t.request(ops, "PUT", limitPath(ops.id), RAISE);
		expect((await answer.json()) as AccountServerLimitDto).toMatchObject({
			maxServers: 5,
		});
	});

	itMongo("is closed to customers, API keys and unknown accounts", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const owner = await createUser("owner");
		const path = limitPath(owner.id);
		expect((await w.t.request(owner, "PUT", path, RAISE)).status).toBe(404);
		const { key } = await w.key(ops, {
			ownerKey: true,
			permissions: [...PERMISSIONS],
			serverIds: "*",
		});
		const byKey = await w.call(key, "PUT", path, RAISE);
		expect(byKey.status).toBe(403);
		expect(byKey.body.error?.code).toBe("session_required");
		const nobody = limitPath("64f0000000000000000000ff");
		expect((await w.t.request(ops, "PUT", nobody, RAISE)).status).toBe(404);
		const noReason = { maxServers: 3 };
		expect((await w.t.request(ops, "PUT", path, noReason)).status).toBe(400);
		expect(await AccountLimit.countDocuments({})).toBe(0);
	});
});

describe("GET /api/servers?externalRef=", () => {
	itMongo("finds only the caller's own servers", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const other = await createUser("other");
		const mine = await createGameServer(ops.id, { externalRef: "cust-1" });
		await createGameServer(ops.id, { externalRef: "cust-2" });
		await createGameServer(ops.id);
		const shared = await createGameServer(other.id, { externalRef: "cust-1" });
		await createGameServer(other.id, { externalRef: "cust-1" });
		await ServerMember.create({
			invitedBy: other.id,
			permissions: ["power"],
			serverId: shared._id,
			userId: ops.id,
		});
		const list = async (query: string) => {
			const answer = await w.t.request(ops, "GET", `/api/servers${query}`);
			const { servers } = (await answer.json()) as {
				servers: { externalRef?: string; id: string }[];
			};
			return servers;
		};
		expect(await list("")).toHaveLength(4);
		const found = await list("?externalRef=cust-1");
		expect(found.map((server) => server.id)).toEqual([mine._id.toString()]);
		expect(found[0]?.externalRef).toBe("cust-1");
		expect(await list("?externalRef=cust-9")).toEqual([]);
		const bad = await w.t.request(ops, "GET", "/api/servers?externalRef=a%20b");
		expect(bad.status).toBe(400);
	});

	itMongo("a partner key finds only what it sold", async () => {
		const w = partnerWorld();
		const ops = await operator();
		const { key } = await w.key(ops);
		await createGameServer(ops.id, { externalRef: "order-42" });
		const made = await w.call(key, "POST", PARTNER_PATH, CHECKOUT);
		const found = await w.call(key, "GET", "/api/servers?externalRef=order-42");
		expect(found.body.servers?.map((server) => server.id)).toEqual([
			made.body.server?.id ?? "",
		]);
	});
});
