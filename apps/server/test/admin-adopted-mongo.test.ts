import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type {
	AdoptServerResponse,
	DetachServerResponse,
} from "@alchemy/shared/adopted-servers";
import type { CreateApiKeyResponse } from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import { hashToken } from "../src/lib/tokens";
import {
	ADDRESS_IN_USE_CODE,
	ADOPTED_WAITING_MESSAGE,
	NOT_ADOPTED_CODE,
} from "../src/services/adopted-servers";
import { createGameServer, createTestApp, createUser } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { OPS_EMAIL } from "./helpers/starts-paused-world";

/**
 * #55: an operator adopts a machine that already runs a game (the agent
 * token is shown once) and detaches it again. Neither queues a job, bills
 * or touches the machine. Customers get 403, anonymous callers 401 and
 * API keys without `adoptServers` 403 (with it:
 * `admin-adopted-keys-mongo.test.ts`).
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

const ADOPT = "/api/admin/servers/adopt";
const detachPath = (serverId: string) =>
	`/api/admin/servers/${serverId}/detach`;
/** A documentation address, never a real machine. */
const ADDRESS = "203.0.113.30";

async function world() {
	const t = createTestApp({
		config: { adminEmails: new Set([OPS_EMAIL]) },
	});
	const ops = await createUser("ops", { email: OPS_EMAIL });
	const owner = await createUser("owner");
	const body = {
		fileOwner: "1001:1001",
		gameId: "tf2",
		ipv4: ADDRESS,
		location: "southeastasia",
		name: "Adopted TF2",
		note: "Moved in by hand",
		ownerUserId: owner.id,
		ports: [{ port: 27_015, protocol: "udp" }],
		unit: "tf2.service",
	};
	const adopt = async () => {
		const answer = await t.request(ops, "POST", ADOPT, body);
		expect(answer.status).toBe(201);
		return (await answer.json()) as AdoptServerResponse;
	};
	return { adopt, body, ops, owner, t };
}

describe("adopting a server", () => {
	itMongo("stores it adopted and free, queues nothing", async () => {
		const { adopt, ops, owner } = await world();
		const { agentToken, serverId } = await adopt();
		expect(agentToken.length).toBeGreaterThan(20);

		const stored = await GameServer.findById(serverId).lean();
		expect(stored).toMatchObject({
			adopted: {
				by: OPS_EMAIL,
				fileOwner: "1001:1001",
				note: "Moved in by hand",
				ports: [{ port: 27_015, protocol: "udp" }],
				unit: "tf2.service",
			},
			agentTokenHash: hashToken(agentToken),
			autoHibernate: { enabled: false },
			autoWake: { enabled: false },
			billing: { mode: "free" },
			gameId: "tf2",
			ipv4: ADDRESS,
			status: "unreachable",
			statusMessage: ADOPTED_WAITING_MESSAGE,
		});
		expect(stored?.userId.toString()).toBe(owner.id);
		// Only the hash is kept: the token is shown once.
		expect(JSON.stringify(stored)).not.toContain(agentToken);
		expect(await ProvisionJob.countDocuments({})).toBe(0);
		expect(
			await ActivityLog.countDocuments({
				type: "server.adopted",
				userId: ops.id,
			})
		).toBe(1);
	});

	itMongo("refuses an address a live server already has", async () => {
		const { adopt, body, ops, t } = await world();
		await adopt();
		const again = await t.request(ops, "POST", ADOPT, body);
		expect(again.status).toBe(409);
		expect(await again.json()).toMatchObject({
			error: { code: ADDRESS_IN_USE_CODE },
		});
		expect(await GameServer.countDocuments({})).toBe(1);
	});

	itMongo("refuses an unknown owner or a bad unit", async () => {
		const { body, ops, t } = await world();
		for (const bad of [
			{ ...body, ownerUserId: "0".repeat(24) },
			{ ...body, unit: "tf2" },
			{ ...body, ipv4: "not an address" },
		]) {
			const answer = await t.request(ops, "POST", ADOPT, bad);
			expect(answer.status).toBe(400);
		}
		expect(await GameServer.countDocuments({})).toBe(0);
	});
});

describe("detaching a server", () => {
	itMongo("soft-deletes it, revokes the token, queues nothing", async () => {
		const { adopt, body, ops, t } = await world();
		const { serverId } = await adopt();
		const answer = await t.request(ops, "POST", detachPath(serverId));
		expect(answer.status).toBe(200);
		expect((await answer.json()) as DetachServerResponse).toEqual({
			detached: true,
			serverId,
		});

		const stored = await GameServer.findById(serverId).lean();
		expect(stored).toMatchObject({
			agentTokenHash: null,
			agentTokenHashNext: null,
			deletedAt: expect.any(Date),
			status: "deleted",
		});
		expect(await ProvisionJob.countDocuments({})).toBe(0);
		expect(await ActivityLog.countDocuments({ type: "server.detached" })).toBe(
			1
		);

		// Gone: a second detach is 404, and the address may be adopted again.
		const twice = await t.request(ops, "POST", detachPath(serverId));
		expect(twice.status).toBe(404);
		const readopted = await t.request(ops, "POST", ADOPT, body);
		expect(readopted.status).toBe(201);
	});

	itMongo("refuses a server that is not adopted", async () => {
		const { ops, owner, t } = await world();
		const ordinary = await createGameServer(owner.id);
		const id = ordinary._id.toString();
		const answer = await t.request(ops, "POST", detachPath(id));
		expect(answer.status).toBe(409);
		expect(await answer.json()).toMatchObject({
			error: { code: NOT_ADOPTED_CODE },
		});
		expect((await GameServer.findById(id).lean())?.status).toBe(
			ordinary.status
		);
		const unknown = await t.request(ops, "POST", detachPath("0".repeat(24)));
		expect(unknown.status).toBe(404);
	});
});

describe("who may adopt or detach", () => {
	itMongo("customers get 403 and anonymous callers 401", async () => {
		const { adopt, body, owner, t } = await world();
		const { serverId } = await adopt();
		// The owner of the adopted server is not an operator either.
		for (const user of [owner, await createUser("stranger")]) {
			const adopted = await t.request(user, "POST", ADOPT, body);
			expect(adopted.status).toBe(403);
			const detached = await t.request(user, "POST", detachPath(serverId));
			expect(detached.status).toBe(403);
		}
		expect((await t.request(null, "POST", ADOPT, body)).status).toBe(401);
		const anonymous = await t.request(null, "POST", detachPath(serverId));
		expect(anonymous.status).toBe(401);
		expect((await GameServer.findById(serverId).lean())?.status).toBe(
			"unreachable"
		);
		expect(await GameServer.countDocuments({})).toBe(1);
	});

	itMongo("an operator's owner key for all servers is refused", async () => {
		const { adopt, body, ops, t } = await world();
		const { serverId } = await adopt();
		const minted = await t.request(ops, "POST", "/api/account/api-keys", {
			name: "service",
			scope: {
				ownerKey: true,
				permissions: [...PERMISSIONS],
				serverIds: "*",
			},
		});
		expect(minted.status).toBe(201);
		const { key } = (await minted.json()) as CreateApiKeyResponse;
		for (const path of [ADOPT, detachPath(serverId)]) {
			const answer = await t.app.request(path, {
				body: JSON.stringify(body),
				headers: {
					authorization: `Bearer ${key}`,
					"content-type": "application/json",
				},
				method: "POST",
			});
			expect(answer.status).toBe(403);
		}
		expect((await GameServer.findById(serverId).lean())?.status).toBe(
			"unreachable"
		);
		expect(await GameServer.countDocuments({})).toBe(1);
	});
});
