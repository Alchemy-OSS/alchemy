import { describe, expect } from "bun:test";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import type { GameServerDto } from "@alchemy/shared/api";
import { API_KEY_HEADER, type ApiKeyScope } from "@alchemy/shared/api-keys";
import { accessFor } from "@alchemy/shared/permissions";

import {
	type GuardedSocket,
	refreshAccess,
	type SocketCaller,
} from "../src/routes/socket-guards";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * The owner's billing (subscription id and dates, a partner's own id of the
 * server) is the owner's: a member reads the server without it.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [GameServer, ServerMember],
});

const PERIOD_END = "2027-03-01T00:00:00.000Z";
const SCOPE: ApiKeyScope = {
	ownerKey: false,
	permissions: ["power"],
	serverIds: "*",
};

/** A paid server with a member who holds every permission but billing. */
async function world() {
	const t = createTestApp();
	const owner = await createUser("owner");
	const member = await createUser("member");
	const server = await createGameServer(owner.id, {
		billing: {
			currentPeriodEnd: new Date(PERIOD_END),
			endingSubscriptionId: "sub_1",
			mode: "subscription",
			subscriptionId: "sub_1",
		},
		externalRef: "customer-42",
	});
	await ServerMember.create({
		invitedBy: owner.id,
		permissions: ["power", "settings"],
		serverId: server._id,
		userId: member.id,
	});
	return { member, owner, serverId: server._id.toString(), t };
}

const OWNER_VIEW = {
	billing: {
		cancelAtPeriodEnd: true,
		currentPeriodEnd: PERIOD_END,
		mode: "subscription",
		subscriptionId: "sub_1",
	},
	externalRef: "customer-42",
};
const MEMBER_BILLING: GameServerDto["billing"] = {
	currentPeriodEnd: null,
	mode: "subscription",
	subscriptionId: null,
};

describe("the owner's billing in a server's data", () => {
	itMongo("a member gets neither the ids nor the dates", async () => {
		const { member, owner, serverId, t } = await world();
		const one = await t.request(member, "GET", `/api/servers/${serverId}`);
		const list = await t.request(member, "GET", "/api/servers");
		const seen = [
			(await one.json()) as GameServerDto,
			...((await list.json()) as { servers: GameServerDto[] }).servers,
		];
		expect(seen).toHaveLength(2);
		for (const server of seen) {
			expect(server.id).toBe(serverId);
			expect(server.billing).toEqual(MEMBER_BILLING);
			expect(server).not.toHaveProperty("externalRef");
		}
		const own = await t.request(owner, "GET", `/api/servers/${serverId}`);
		expect(await own.json()).toMatchObject(OWNER_VIEW);
	});

	itMongo("the owner's own limited API key still gets it", async () => {
		const { owner, serverId, t } = await world();
		const created = await t.request(owner, "POST", "/api/account/api-keys", {
			name: "shop",
			scope: SCOPE,
		});
		expect(created.status).toBeLessThan(300);
		const { key } = (await created.json()) as { key: string };
		const answer = await t.app.request(`/api/servers/${serverId}`, {
			headers: { [API_KEY_HEADER]: key },
		});
		expect(answer.status).toBe(200);
		const server = (await answer.json()) as GameServerDto;
		expect(server.access?.role).toBe("member");
		expect(server).toMatchObject(OWNER_VIEW);
	});

	itMongo("a key's socket hears that its account handed it over", async () => {
		const { owner, serverId } = await world();
		const caller: SocketCaller = {
			keyId: "key-1",
			scope: SCOPE,
			sessionId: null,
			user: owner as never,
		};
		const heard: boolean[] = [];
		const access = accessFor("member", ["power"]);
		const socket: GuardedSocket = {
			access: () => access,
			isRevoked: () => false,
			revoke: () => undefined,
			setAccess: () => undefined,
			setOwner: (owns) => heard.push(owns),
		};
		await refreshAccess(serverId, caller, socket);
		const buyer = await createUser("buyer");
		await GameServer.updateOne(
			{ _id: serverId },
			{ $set: { userId: buyer.id } }
		);
		await ServerMember.create({
			invitedBy: buyer.id,
			permissions: ["power"],
			serverId,
			userId: owner.id,
		});
		await refreshAccess(serverId, caller, socket);
		expect(heard).toEqual([true, false]);
	});
});
