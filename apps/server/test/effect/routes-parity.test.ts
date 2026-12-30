/**
 * Byte-for-byte answers of the route groups moved onto Effect (health,
 * catalog, status, platform, invites, backups, players, schedules), without
 * MongoDB: model calls are stubbed. The snapshots were recorded on the Hono
 * handlers before the move, so a converted route must answer the same
 * status, headers and body text.
 */
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	type Mock,
	setSystemTime,
	spyOn,
	test,
} from "bun:test";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import {
	CLIENT_CAPABILITIES_HEADER,
	formatClientCapabilities,
} from "@alchemy/shared/api";
import mongoose from "mongoose";

import { RpcError } from "../../src/tunnel/rpc";
import { createTestApp, type TestUser } from "../helpers/app";
import { maskDigests } from "../helpers/digests";

const NOW = new Date("2026-11-28T12:00:00.000Z");
const SERVER_ID = "507f1f77bcf86cd799439011";
const OTHER_SERVER_ID = "507f1f77bcf86cd799439012";
const SCHEDULE_ID = "507f1f77bcf86cd799439021";
const INVITE_ID = "507f1f77bcf86cd799439031";
const ORIGIN = { origin: "https://app.test" };
const TOKEN = "a".repeat(32);

// Non-ObjectId user ids: user lookups (`findUsers`) skip MongoDB for them.
const owner: TestUser = {
	email: "owner@example.test",
	emailVerified: true,
	id: "user-owner",
	name: "owner",
};
const member: TestUser = {
	email: "member@example.test",
	emailVerified: true,
	id: "user-member",
	name: "member",
};

/** A chainable stand-in for a mongoose query resolving to `value`. */
function query<T>(value: T) {
	const chain = {
		exec: () => Promise.resolve(value),
		lean: () => chain,
		select: () => chain,
		sort: () => chain,
	};
	return chain;
}

function fakeServer(fields: Record<string, unknown> = {}) {
	return {
		_id: { toString: () => SERVER_ID },
		desiredState: "running",
		gameId: "minecraft-java",
		name: "Test server",
		planId: "ember",
		status: "active",
		userId: owner.id,
		...fields,
	};
}

let server: ReturnType<typeof fakeServer> | null = null;
let membership: Record<string, unknown> | null = null;
const mocks: Mock<(...args: never[]) => unknown>[] = [];

function stub<T extends object>(
	target: T,
	key: keyof T & string,
	impl: (...args: never[]) => unknown
) {
	const mock = spyOn(target, key as never).mockImplementation(
		impl as never
	) as unknown as Mock<(...args: never[]) => unknown>;
	mocks.push(mock);
	return mock;
}

async function snap(response: Response) {
	return {
		body: maskDigests(await response.text()),
		cacheControl: response.headers.get("cache-control"),
		contentType: response.headers.get("content-type"),
		location: response.headers.get("location"),
		retryAfter: response.headers.get("retry-after"),
		status: response.status,
		vary: response.headers.get("vary"),
	};
}

beforeAll(() => {
	// An unstubbed model call fails at once instead of waiting 10 s.
	mongoose.set("bufferCommands", false);
});

afterAll(() => {
	mongoose.set("bufferCommands", true);
});

beforeEach(() => {
	setSystemTime(NOW);
	server = fakeServer();
	membership = null;
	stub(AccountDeletion, "exists", () => query(null));
	stub(ActivityLog, "create", () => Promise.resolve({}));
	stub(GameServer, "findById", (id: string) =>
		query(String(id) === SERVER_ID ? server : null)
	);
	stub(ServerMember, "findOne", () => query(membership));
});

afterEach(() => {
	for (const mock of mocks.splice(0)) {
		mock.mockRestore();
	}
	setSystemTime();
});

describe("health", () => {
	test("GET /health, /health/live, /health/ready", async () => {
		const { request } = createTestApp();
		expect(await snap(await request(null, "GET", "/health"))).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", "/health/live"))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", "/health/ready"))
		).toMatchSnapshot();
	});
});

describe("catalog", () => {
	test("GET /api/catalog with and without client capabilities", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(null, "GET", "/api/catalog"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(null, "GET", "/api/catalog", undefined, {
					[CLIENT_CAPABILITIES_HEADER]: formatClientCapabilities(),
				})
			)
		).toMatchSnapshot();
	});

	test("GET /api/catalog/minecraft/versions rejects a bad query", async () => {
		const { request } = createTestApp();
		expect(
			await snap(
				await request(null, "GET", "/api/catalog/minecraft/versions?type=nope")
			)
		).toMatchSnapshot();
	});
});

describe("status", () => {
	test("GET /api/status", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(null, "GET", "/api/status"))
		).toMatchSnapshot();
	});
});

describe("platform", () => {
	const entry = {
		email: "player@example.test",
		location: "fsn1",
		reason: "sold_out",
	};

	test("GET /api/plans/availability and /api/legal", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(null, "GET", "/api/plans/availability"))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", "/api/legal"))
		).toMatchSnapshot();
	});

	test("POST /api/waitlist errors", async () => {
		const { deps, request } = createTestApp({
			config: { turnstile: { secretKey: "secret", siteKey: "site" } },
		});
		expect(
			await snap(await request(null, "POST", "/api/waitlist", "{", ORIGIN))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "POST", "/api/waitlist", {}, ORIGIN))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "POST", "/api/waitlist", entry, ORIGIN))
		).toMatchSnapshot();
		stub(deps.limits.waitlist, "take", () => 7);
		expect(
			await snap(await request(null, "POST", "/api/waitlist", entry, ORIGIN))
		).toMatchSnapshot();
	});
});

describe("invites", () => {
	const invite = (fields: Record<string, unknown> = {}) => ({
		_id: { toString: () => INVITE_ID },
		email: member.email,
		expiresAt: new Date(NOW.getTime() + 86_400_000),
		invitedBy: owner.id,
		permissions: ["console.read", "files.read"],
		serverId: { toString: () => SERVER_ID },
		status: "pending",
		...fields,
	});

	test("auth and token errors", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(null, "GET", `/api/invites/${TOKEN}`))
		).toMatchSnapshot();
		expect(
			await snap(await request(member, "GET", "/api/invites/short"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(member, "POST", "/api/invites/short/accept", {}, ORIGIN)
			)
		).toMatchSnapshot();
		stub(ServerInvite, "findOne", () => query(null));
		expect(
			await snap(await request(member, "GET", `/api/invites/${TOKEN}`))
		).toMatchSnapshot();
	});

	test("GET a revoked invite or one of a deleted server", async () => {
		const { request } = createTestApp();
		let current: Record<string, unknown> = invite();
		stub(ServerInvite, "findOne", () => query(current));
		server = null;
		expect(
			await snap(await request(member, "GET", `/api/invites/${TOKEN}`))
		).toMatchSnapshot();
		server = fakeServer();
		current = invite({ status: "revoked" });
		// The inviter lookup is skipped for non-ObjectId ids.
		expect(
			await snap(await request(member, "GET", `/api/invites/${TOKEN}`))
		).toMatchSnapshot();
		current = invite();
		expect(
			await snap(await request(member, "GET", `/api/invites/${TOKEN}`))
		).toMatchSnapshot();
	});

	test("POST accept: already accepted, refused, accepted", async () => {
		const { request } = createTestApp();
		const used = { acceptedAt: NOW, status: "accepted" };
		let current = invite({ ...used, acceptedBy: member.id });
		stub(ServerInvite, "findOne", () => query(current));
		const accept = (user: TestUser) =>
			request(user, "POST", `/api/invites/${TOKEN}/accept`, {}, ORIGIN);
		expect(await snap(await accept(member))).toMatchSnapshot();
		current = invite({ acceptedBy: "someone", status: "accepted" });
		expect(await snap(await accept(member))).toMatchSnapshot();
		current = invite({ status: "revoked" });
		expect(await snap(await accept(member))).toMatchSnapshot();
		current = invite();
		expect(await snap(await accept(owner))).toMatchSnapshot();
		current = invite({ email: "else@example.test" });
		expect(await snap(await accept(member))).toMatchSnapshot();
		current = invite();
		expect(
			await snap(await accept({ ...member, emailVerified: false }))
		).toMatchSnapshot();
		stub(ServerInvite, "findOneAndUpdate", () => query(null));
		expect(await snap(await accept(member))).toMatchSnapshot();
		mocks.pop()?.mockRestore();
		stub(ServerInvite, "findOneAndUpdate", () => query({ _id: INVITE_ID }));
		const upsert = stub(ServerMember, "updateOne", () => query({}));
		expect(await snap(await accept(member))).toMatchSnapshot();
		expect(upsert).toHaveBeenCalledTimes(1);
	});
});

describe("backups", () => {
	const listing = (offsite: Record<string, unknown>) => ({
		backups: [],
		offsite,
	});

	test("access errors", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(owner, "GET", "/api/servers/nope/backups"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", `/api/servers/${OTHER_SERVER_ID}/backups`)
			)
		).toMatchSnapshot();
		membership = { permissions: ["console.read"], userId: member.id };
		expect(
			await snap(
				await request(member, "GET", `/api/servers/${SERVER_ID}/backups`)
			)
		).toMatchSnapshot();
	});

	test("list, create, upload, download, restore, delete", async () => {
		const { deps, request } = createTestApp();
		const base = `/api/servers/${SERVER_ID}/backups`;
		let offsite: Record<string, unknown> = { enabled: true };
		stub(deps.offsite, "list", () => Promise.resolve(listing(offsite)));
		stub(deps.offsite, "defaultOffsite", () => Promise.resolve(false));
		stub(deps.hub, "call", () =>
			Promise.resolve({ id: "b-1", name: "Nightly" })
		);
		stub(
			deps.offsite,
			"recordCreated",
			(_serverId: string, backup: { id: string }) =>
				Promise.resolve({ id: backup.id, state: "creating" })
		);
		stub(deps.offsite, "upload", () =>
			Promise.resolve({ id: "b-1", state: "uploading" })
		);
		stub(deps.offsite, "downloadUrl", () =>
			Promise.resolve("https://s3.test/b-1?sig=1")
		);
		stub(deps.offsite, "restore", () => Promise.resolve());
		stub(deps.offsite, "delete", () => Promise.resolve());

		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		expect(
			await snap(await request(owner, "POST", base, "{", ORIGIN))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", base, { name: "Nightly" }, ORIGIN)
			)
		).toMatchSnapshot();
		// Default name: from the (frozen) clock.
		expect(
			await snap(await request(owner, "POST", base, {}, ORIGIN))
		).toMatchSnapshot();
		offsite = { enabled: false, reason: "plan_no_slots" };
		expect(
			await snap(await request(owner, "POST", base, { offsite: true }, ORIGIN))
		).toMatchSnapshot();
		offsite = { enabled: false, reason: "agent_outdated" };
		expect(
			await snap(await request(owner, "POST", base, { offsite: true }, ORIGIN))
		).toMatchSnapshot();
		offsite = { enabled: false, reason: "disabled" };
		expect(
			await snap(await request(owner, "POST", base, { offsite: true }, ORIGIN))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", `${base}/bad%20id!/offsite`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", `${base}/b-1/offsite`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${base}/b-1/download`))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", `${base}/b-1/restore`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${base}/b-1?scope=bogus`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${base}/b-1?scope=local`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "DELETE", `${base}/b-1`, undefined, ORIGIN)
			)
		).toMatchSnapshot();
	});
});

describe("players", () => {
	const base = `/api/servers/${SERVER_ID}/players`;

	test("GET players: offline, outdated, live, agent errors", async () => {
		const { deps, request } = createTestApp();
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		stub(deps.hub, "isConnected", () => true);
		const feature = stub(deps.hub, "hasFeature", () => false);
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		feature.mockImplementation((() => true) as never);
		let outcome: () => Promise<unknown> = () =>
			Promise.resolve({
				fetchedAt: NOW.getTime(),
				max: 10,
				online: 1,
				players: [{ name: "Steve" }],
				source: "query",
				supported: true,
			});
		stub(deps.hub, "call", () => outcome());
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		outcome = () => Promise.reject(new RpcError("agent_offline", "gone"));
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		outcome = () => Promise.reject(new RpcError("timeout", "too slow"));
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		outcome = () => Promise.reject(new Error("boom"));
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
	});

	test("POST action and GET lists", async () => {
		const { deps, request } = createTestApp();
		const calls: unknown[] = [];
		let readText: () => Promise<unknown> = () =>
			Promise.resolve({ content: '[{"name":"Steve","uuid":"x"}]' });
		stub(deps.hub, "call", (_id: string, method: string, params: unknown) => {
			calls.push([method, params]);
			return method === "fs.readText" ? readText() : Promise.resolve({});
		});
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${base}/action`,
					{ action: "nope" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${base}/action`,
					{ action: "kick", name: "Steve", reason: "afk" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		stub(deps.limits.commands, "take", () => 5);
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${base}/action`,
					{ action: "kick", name: "Steve" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${base}/lists`))
		).toMatchSnapshot();
		readText = () => Promise.reject(new RpcError("not_found", "missing"));
		expect(
			await snap(await request(owner, "GET", `${base}/lists`))
		).toMatchSnapshot();
		readText = () => Promise.reject(new RpcError("agent_offline", "gone"));
		expect(
			await snap(await request(owner, "GET", `${base}/lists`))
		).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});
});

describe("schedules", () => {
	const base = `/api/servers/${SERVER_ID}/schedules`;
	const input = {
		cron: "0 4 * * *",
		name: "Nightly restart",
		steps: [{ action: "restart", type: "power" }],
	};
	const scheduleDoc = (fields: Record<string, unknown> = {}) =>
		new Schedule({
			_id: SCHEDULE_ID,
			createdAt: NOW,
			cron: "0 4 * * *",
			enabled: true,
			name: "Nightly restart",
			nextRunAt: new Date("2026-11-29T04:00:00.000Z"),
			serverId: SERVER_ID,
			steps: [{ action: "restart", type: "power" }],
			timezone: "UTC",
			updatedAt: NOW,
			userId: owner.id,
			...fields,
		});

	test("list and create", async () => {
		const { request } = createTestApp();
		stub(Schedule, "find", () => query([scheduleDoc()]));
		expect(await snap(await request(owner, "GET", base))).toMatchSnapshot();
		let count = 0;
		stub(Schedule, "countDocuments", () => query(count));
		stub(Schedule, "create", (fields: Record<string, unknown>) =>
			Promise.resolve(scheduleDoc(fields))
		);
		expect(
			await snap(
				await request(owner, "POST", base, { ...input, cron: "nope" }, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					base,
					{ ...input, cron: "0 4 * * *", timezone: "Mars/Olympus" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "POST", base, input, ORIGIN))
		).toMatchSnapshot();
		count = 99;
		expect(
			await snap(await request(owner, "POST", base, input, ORIGIN))
		).toMatchSnapshot();
		server = fakeServer({ desiredState: "deleted" });
		expect(
			await snap(await request(owner, "POST", base, input, ORIGIN))
		).toMatchSnapshot();
		server = fakeServer();
		membership = { permissions: ["schedules"], userId: member.id };
		expect(
			await snap(await request(member, "POST", base, input, ORIGIN))
		).toMatchSnapshot();
	});

	test("update, delete, run now", async () => {
		const { deps, request } = createTestApp();
		let found: unknown = scheduleDoc();
		stub(Schedule, "findOne", () => query(found));
		stub(Schedule, "findOneAndUpdate", (_filter: unknown, update: unknown) =>
			query(
				scheduleDoc(
					(update as { $set: Record<string, unknown> }).$set as Record<
						string,
						unknown
					>
				)
			)
		);
		let deleted: unknown = null;
		stub(Schedule, "findOneAndDelete", () => query(deleted));
		stub(deps.scheduler, "runNow", () =>
			Promise.resolve(scheduleDoc({ enabled: false }))
		);
		expect(
			await snap(await request(owner, "PATCH", `${base}/nope`, {}, ORIGIN))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"PATCH",
					`${base}/${SCHEDULE_ID}`,
					{ cron: "*/5 * * * *", enabled: true },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"PATCH",
					`${base}/${SCHEDULE_ID}`,
					{ cron: "nope" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${base}/${SCHEDULE_ID}`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		deleted = scheduleDoc();
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${base}/${SCHEDULE_ID}`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", `${base}/${SCHEDULE_ID}/run`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		found = null;
		expect(
			await snap(
				await request(owner, "POST", `${base}/${SCHEDULE_ID}/run`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		membership = { permissions: ["schedules"], userId: member.id };
		found = scheduleDoc();
		expect(
			await snap(
				await request(member, "POST", `${base}/${SCHEDULE_ID}/run`, {}, ORIGIN)
			)
		).toMatchSnapshot();
	});
});
