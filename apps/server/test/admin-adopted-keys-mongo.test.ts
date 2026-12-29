import { describe, expect } from "bun:test";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { AccountAuditResponse } from "@alchemy/shared/account-security";
import type { AdoptServerResponse } from "@alchemy/shared/adopted-servers";
import type {
	ApiKeyScope,
	CreateApiKeyResponse,
} from "@alchemy/shared/api-keys";
import { API_ROUTES } from "@alchemy/shared/openapi";
import { PERMISSIONS } from "@alchemy/shared/permissions";

import {
	createGameServer,
	createTestApp,
	createUser,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { OPS_EMAIL } from "./helpers/starts-paused-world";

/**
 * #109: an operator's API key with `adoptServers` adopts a server and
 * detaches it again, both in the audit log with the key. It detaches no
 * server that it did not adopt itself, and opens no other operator route.
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [ActivityLog, GameServer, ProvisionJob],
});

const ADOPT = "/api/admin/servers/adopt";
const detachPath = (serverId: string) =>
	`/api/admin/servers/${serverId}/detach`;
/** Documentation addresses, never real machines. */
const ADDRESS = "203.0.113.40";
const OTHER_ADDRESS = "203.0.113.41";

const ADOPT_KEY: ApiKeyScope = {
	adoptServers: true,
	ownerKey: false,
	permissions: ["console.read"],
	serverIds: "created",
};
const CREATE_KEY: ApiKeyScope = {
	createServers: { max: 2 },
	ownerKey: true,
	permissions: [...PERMISSIONS],
	serverIds: "created",
};
const WIDE_KEY: ApiKeyScope = {
	ownerKey: true,
	permissions: [...PERMISSIONS],
	serverIds: "*",
};

function world(adminEmail = OPS_EMAIL) {
	const t = createTestApp({ config: { adminEmails: new Set([adminEmail]) } });
	const mint = async (user: TestUser, scope: unknown) =>
		await t.request(user, "POST", "/api/account/api-keys", {
			name: "platform",
			scope,
		});
	const key = async (user: TestUser, scope: ApiKeyScope) => {
		const response = await mint(user, scope);
		expect(response.status).toBe(201);
		return (await response.json()) as CreateApiKeyResponse;
	};
	const call = async (
		secret: string,
		method: string,
		path: string,
		body?: unknown
	) => {
		const response = await t.app.request(path, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				authorization: `Bearer ${secret}`,
				"content-type": "application/json",
			},
			method,
		});
		const json = (await response.json().catch(() => null)) as
			| (Partial<AdoptServerResponse> & { error?: { code: string } })
			| null;
		return {
			code: json?.error?.code ?? null,
			serverId: json?.serverId ?? "",
			status: response.status,
		};
	};
	return { call, key, mint, t };
}

const operator = () => createUser("ops", { email: OPS_EMAIL });

const adoption = (ownerUserId: string, ipv4 = ADDRESS) => ({
	gameId: "tf2",
	ipv4,
	location: "southeastasia",
	name: "Adopted TF2",
	ownerUserId,
	unit: "tf2.service",
});

const statusOf = async (serverId: string) =>
	(await GameServer.findById(serverId).lean())?.status;

describe("an operator's key that adopts servers", () => {
	itMongo("adopts, then detaches, both logged with the key", async () => {
		const { call, key, t } = world();
		const ops = await operator();
		const owner = await createUser("owner");
		const { apiKey, key: secret } = await key(ops, ADOPT_KEY);

		const adopted = await call(secret, "POST", ADOPT, adoption(owner.id));
		expect(adopted.status).toBe(201);
		const { serverId } = adopted;
		const stored = await GameServer.findById(serverId).lean();
		expect(stored).toMatchObject({
			adopted: { by: OPS_EMAIL, byKeyId: apiKey.id },
			billing: { mode: "free" },
			status: "unreachable",
		});

		const detached = await call(secret, "POST", detachPath(serverId));
		expect(detached.status).toBe(200);
		expect(await statusOf(serverId)).toBe("deleted");
		expect(await ProvisionJob.countDocuments({})).toBe(0);

		const rows = await ActivityLog.find({ serverId }).lean();
		expect(rows.map((row) => row.type).sort()).toEqual([
			"server.adopted",
			"server.detached",
		]);
		for (const row of rows) {
			expect(row).toMatchObject({
				actorType: "api_key",
				keyId: apiKey.id,
				userId: ops.id,
			});
		}
		expect(JSON.stringify(rows)).not.toContain(secret);

		// The operator reads both in their own audit log.
		const answer = await t.request(ops, "GET", "/api/account/audit");
		const { entries } = (await answer.json()) as AccountAuditResponse;
		const byKey = entries.filter((entry) => entry.keyId === apiKey.id);
		expect(byKey.map((entry) => entry.type).sort()).toEqual([
			"server.adopted",
			"server.detached",
		]);

		// Gone for the key too.
		const twice = await call(secret, "POST", detachPath(serverId));
		expect(twice.status).toBe(404);
	});

	itMongo("detaches no server that it did not adopt itself", async () => {
		const { call, key, t } = world();
		const ops = await operator();
		const { key: secret } = await key(ops, ADOPT_KEY);
		const { key: second } = await key(ops, ADOPT_KEY);

		const bySession = await t.request(ops, "POST", ADOPT, adoption(ops.id));
		expect(bySession.status).toBe(201);
		const { serverId: sessions } =
			(await bySession.json()) as AdoptServerResponse;
		const { serverId: seconds } = await call(
			second,
			"POST",
			ADOPT,
			adoption(ops.id, OTHER_ADDRESS)
		);
		const ordinary = await createGameServer(ops.id);
		const before = ordinary.status;

		for (const id of [
			sessions,
			seconds,
			ordinary._id.toString(),
			"0".repeat(24),
		]) {
			const answer = await call(secret, "POST", detachPath(id));
			expect(answer).toMatchObject({ code: "not_found", status: 404 });
		}
		expect(await statusOf(sessions)).toBe("unreachable");
		expect(await statusOf(seconds)).toBe("unreachable");
		expect(await statusOf(ordinary._id.toString())).toBe(before);
		expect(await ActivityLog.countDocuments({ type: "server.detached" })).toBe(
			0
		);

		// The operator, signed in, detaches what a key adopted.
		const own = await t.request(ops, "POST", detachPath(seconds));
		expect(own.status).toBe(200);
	});

	itMongo("reaches no server, not even one it adopted", async () => {
		const { call, key } = world();
		const ops = await operator();
		const { key: secret } = await key(ops, ADOPT_KEY);
		const { serverId } = await call(secret, "POST", ADOPT, adoption(ops.id));
		const path = `/api/servers/${serverId}`;
		expect((await call(secret, "GET", path)).status).toBe(404);
		expect((await call(secret, "DELETE", path)).status).toBe(404);
		expect(await statusOf(serverId)).toBe("unreachable");
	});

	itMongo("keys without the scope adopt and detach nothing", async () => {
		const { call, key, t } = world();
		const ops = await operator();
		const player = await createUser("player");
		const adopted = await t.request(ops, "POST", ADOPT, adoption(ops.id));
		const { serverId } = (await adopted.json()) as AdoptServerResponse;
		const keys = [
			await key(ops, WIDE_KEY),
			await key(ops, CREATE_KEY),
			await key(player, WIDE_KEY),
		];
		for (const { key: secret } of keys) {
			for (const path of [ADOPT, detachPath(serverId)]) {
				const body = adoption(ops.id, OTHER_ADDRESS);
				const answer = await call(secret, "POST", path, body);
				expect(answer).toMatchObject({ code: "forbidden", status: 403 });
			}
		}
		expect(await GameServer.countDocuments({})).toBe(1);
		expect(await statusOf(serverId)).toBe("unreachable");
	});

	itMongo("stops when its user is no longer an operator", async () => {
		const ops = await operator();
		const before = world();
		const { key: secret } = await before.key(ops, ADOPT_KEY);
		const { serverId } = await before.call(
			secret,
			"POST",
			ADOPT,
			adoption(ops.id)
		);
		const after = world("other@example.test");
		const again = adoption(ops.id, OTHER_ADDRESS);
		expect((await after.call(secret, "POST", ADOPT, again)).status).toBe(403);
		expect(
			(await after.call(secret, "POST", detachPath(serverId))).status
		).toBe(403);
		expect(await statusOf(serverId)).toBe("unreachable");
		expect(await GameServer.countDocuments({})).toBe(1);
	});

	itMongo("every other operator route refuses the key", async () => {
		const { call, key } = world();
		const { key: secret } = await key(await operator(), ADOPT_KEY);
		const operatorRoutes = API_ROUTES.filter(
			(route) => route.auth === "operator"
		);
		const open = operatorRoutes.filter(
			(route) => route.operatorKey === "adoptServers"
		);
		expect(open.map((route) => `${route.method} ${route.path}`).sort()).toEqual(
			[`POST ${ADOPT}`, "POST /api/admin/servers/{serverId}/detach"]
		);
		for (const route of operatorRoutes) {
			if (open.includes(route)) {
				continue;
			}
			const path = route.path.replace(/\{[^}]+\}/g, "65f0000000000000000000cc");
			const body = route.method === "GET" ? undefined : {};
			const answer = await call(secret, route.method, path, body);
			expect(`${path} ${answer.status}`).toBe(`${path} 403`);
			// Routes for another key scope know keys, but not this one.
			expect(answer.code).toBe(
				route.operatorKey ? "forbidden" : "session_required"
			);
		}
	});

	itMongo("only operators make one, and never with all servers", async () => {
		const { key, mint, t } = world();
		const ops = await operator();
		const player = await createUser("player");
		expect((await mint(player, ADOPT_KEY)).status).toBe(403);
		for (const serverIds of ["*", ["65f0000000000000000000cc"]]) {
			expect((await mint(ops, { ...ADOPT_KEY, serverIds })).status).toBe(400);
		}
		const plain = await key(player, WIDE_KEY);
		const path = `/api/account/api-keys/${plain.apiKey.id}`;
		const changed = await t.request(player, "PATCH", path, {
			scope: ADOPT_KEY,
		});
		expect(changed.status).toBe(403);
	});
});
