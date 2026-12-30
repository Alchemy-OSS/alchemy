/**
 * Run A: byte-for-byte answers of the route files moved onto Effect in this
 * run (crashes, openapi, mods, public, game-content, server-network),
 * without MongoDB: model calls, Modrinth and agent RPCs are stubbed. The
 * snapshots were recorded on the Hono handlers before the move, so a
 * converted route must answer the same status, headers and body text, and
 * make the same agent calls in the same order.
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
import { createHash } from "node:crypto";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { CrashIncident } from "@alchemy/db/models/crash-incident.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { InstalledModRecord } from "@alchemy/db/models/installed-mod.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { SftpCredential } from "@alchemy/db/models/sftp-credential.model";
import mongoose from "mongoose";

import { ApiHttpError, conflict } from "../../src/lib/errors";
import { TokenBucketLimiter } from "../../src/lib/rate-limit";
import { RpcError } from "../../src/tunnel/rpc";
import { createTestApp, type TestUser } from "../helpers/app";
import { maskDigests } from "../helpers/digests";

const NOW = new Date("2026-11-29T12:00:00.000Z");
const SERVER_ID = "507f1f77bcf86cd799439011";
const OTHER_SERVER_ID = "507f1f77bcf86cd799439012";
const INCIDENT_ID = "507f1f77bcf86cd799439041";
const ORIGIN = { origin: "https://app.test" };
const BASE = `/api/servers/${SERVER_ID}`;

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
		limit: () => chain,
		select: () => chain,
		sort: () => chain,
	};
	return chain;
}

function fakeServer(fields: Record<string, unknown> = {}) {
	return {
		_id: { toString: () => SERVER_ID },
		desiredState: "running",
		eula: { acceptedAt: NOW, acceptedBy: "user-owner" },
		gameId: "minecraft-java",
		location: "fsn1",
		name: "Test server",
		planId: "ember",
		slug: "mc-test",
		status: "active",
		userId: owner.id,
		variables: { TYPE: "PAPER" },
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

type AgentHandler = (params: unknown) => unknown;

/** Scripted agent RPCs by method; returns the calls made, in order. */
function agent(
	deps: ReturnType<typeof createTestApp>["deps"],
	handlers: Record<string, AgentHandler>,
	{ connected = true, features = true } = {}
) {
	const calls: unknown[] = [];
	stub(deps.hub, "isConnected", () => connected);
	stub(deps.hub, "hasFeature", () => features);
	stub(deps.hub, "featuresOf", () => []);
	stub(
		deps.hub,
		"call",
		(_id: string, method: string, params: unknown, options?: unknown) => {
			calls.push([method, maskDigests(params), options ?? null]);
			const handler = handlers[method];
			if (!handler) {
				return Promise.reject(
					new RpcError("not_found", `no stub for ${method}`)
				);
			}
			return Promise.resolve().then(() => handler(params));
		}
	);
	return calls;
}

async function snap(response: Response) {
	return {
		body: await response.text(),
		cacheControl: response.headers.get("cache-control"),
		contentType: response.headers.get("content-type"),
		location: response.headers.get("location"),
		nosniff: response.headers.get("x-content-type-options"),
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

describe("crashes", () => {
	test("GET /:id/crashes: access errors, empty, one incident", async () => {
		const { request } = createTestApp();
		let incidents: unknown[] = [];
		stub(CrashIncident, "find", () => query(incidents));
		expect(
			await snap(await request(owner, "GET", "/api/servers/nope/crashes"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", `/api/servers/${OTHER_SERVER_ID}/crashes`)
			)
		).toMatchSnapshot();
		membership = { permissions: ["files.read"], userId: member.id };
		expect(
			await snap(await request(member, "GET", `${BASE}/crashes`))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${BASE}/crashes`))
		).toMatchSnapshot();
		incidents = [
			{
				_id: { toString: () => INCIDENT_ID },
				at: NOW,
				consoleTail: ["line 1", "line 2"],
				crashReport: null,
				crashReportPath: null,
				lastAt: NOW,
				occurrences: 2,
				serverId: { toString: () => SERVER_ID },
				signatureIds: [],
				state: "open",
			},
		];
		membership = { permissions: ["console.read"], userId: member.id };
		expect(
			await snap(await request(member, "GET", `${BASE}/crashes`))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", `${BASE}/crashes`))
		).toMatchSnapshot();
	});
});

describe("openapi", () => {
	test("GET /api/openapi.json", async () => {
		const { request } = createTestApp();
		const response = await request(null, "GET", "/api/openapi.json");
		const { body, ...rest } = await snap(response);
		// The document is large: its length and sha256 stand for the body text.
		expect({
			...rest,
			bodyLength: body.length,
			bodySha256: createHash("sha256").update(body).digest("hex"),
		}).toMatchSnapshot();
		expect(
			await snap(await request(null, "HEAD", "/api/openapi.json"))
		).toMatchSnapshot();
	});
});

const modVersion = (fields: Record<string, unknown> = {}) => ({
	datePublished: "2026-11-01T00:00:00.000Z",
	dependencies: [
		{ dependencyType: "required", projectId: "DEPPROJ1", versionId: null },
		{ dependencyType: "optional", projectId: "DEPPROJ2", versionId: null },
	],
	downloads: 10,
	files: [
		{
			filename: "cool-mod-1.0.jar",
			primary: true,
			sha1: "a".repeat(40),
			size: 1024,
			url: "https://cdn.modrinth.com/data/PROJ1/versions/V1/cool-mod-1.0.jar",
		},
	],
	gameVersions: ["1.21.4"],
	id: "VERSION1",
	loaders: ["paper"],
	name: "Cool Mod 1.0",
	projectId: "PROJ1",
	versionNumber: "1.0",
	versionType: "release",
	...fields,
});

const modrinthDown = () =>
	new ApiHttpError(
		502,
		"modrinth_unavailable",
		"Modrinth could not be reached, try again later"
	);
const modrinthLimited = () =>
	new ApiHttpError(
		503,
		"modrinth_rate_limited",
		"Modrinth is rate limiting requests, try again in a minute"
	);

describe("mods", () => {
	test("GET /:id/mods: unsupported, empty folder, listed, agent error", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modrinth, "latestRelease", () => Promise.resolve("1.21.4"));
		stub(InstalledModRecord, "find", () =>
			query([
				{
					_id: "r1",
					path: "plugins/cool-mod-1.0.jar",
					projectId: "PROJ1",
					source: "modrinth",
					title: "Cool Mod",
					versionId: "VERSION1",
					versionNumber: "1.0",
				},
			])
		);
		let list: AgentHandler = () => {
			throw new RpcError("not_found", "missing");
		};
		const calls = agent(deps, { "fs.list": (params) => list(params) });
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(
			await snap(await request(owner, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		server = fakeServer({ variables: { TYPE: "VANILLA" } });
		expect(
			await snap(await request(owner, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		server = fakeServer();
		expect(
			await snap(await request(owner, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		list = () => ({
			entries: [
				{
					modifiedAt: NOW.getTime(),
					name: "cool-mod-1.0.jar",
					path: "plugins/cool-mod-1.0.jar",
					size: 1024,
					type: "file",
				},
				{
					modifiedAt: NOW.getTime(),
					name: "other.jar.disabled",
					path: "plugins/other.jar.disabled",
					size: 10,
					type: "file",
				},
				{
					modifiedAt: NOW.getTime(),
					name: "config",
					path: "plugins/config",
					size: 0,
					type: "directory",
				},
			],
		});
		expect(
			await snap(await request(owner, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		list = () => {
			throw new RpcError("agent_offline", "gone");
		};
		expect(
			await snap(await request(owner, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		membership = { permissions: ["files.write"], userId: member.id };
		expect(
			await snap(await request(member, "GET", `${BASE}/mods`))
		).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});

	test("GET /:id/mods/search: target, query, Modrinth and plugin sources", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modrinth, "latestRelease", () => Promise.resolve("1.21.4"));
		let search: () => Promise<unknown> = () =>
			Promise.resolve({ hits: [], limit: 20, offset: 0, totalHits: 0 });
		stub(deps.modrinth, "search", () => search());
		stub(deps.plugins, "search", (source: string) =>
			Promise.resolve({
				hits: [{ source, title: "Essentials" }],
				limit: 20,
				offset: 0,
				totalHits: 1,
			})
		);
		const path = `${BASE}/mods/search`;
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(
			await snap(await request(owner, "GET", `${path}?query=x`))
		).toMatchSnapshot();
		server = fakeServer();
		expect(
			await snap(await request(owner, "GET", `${path}?limit=0`))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${path}?query=cool&limit=5`))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", `${path}?source=hangar&query=essentials`)
			)
		).toMatchSnapshot();
		server = fakeServer({ variables: { TYPE: "FABRIC" } });
		expect(
			await snap(await request(owner, "GET", `${path}?source=spiget`))
		).toMatchSnapshot();
		server = fakeServer();
		search = () => Promise.reject(modrinthDown());
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		search = () => Promise.reject(modrinthLimited());
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		search = () => Promise.reject(new Error("boom"));
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
	});

	test("GET /:id/mods/projects/:projectId/versions", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modrinth, "latestRelease", () => Promise.resolve(null));
		let versions: () => Promise<unknown> = () =>
			Promise.resolve([modVersion()]);
		stub(deps.modrinth, "versions", () => versions());
		stub(deps.plugins, "versions", (source: string, projectId: string) =>
			Promise.resolve([{ projectId, source }])
		);
		const path = (projectId: string, search = "") =>
			`${BASE}/mods/projects/${projectId}/versions${search}`;
		expect(
			await snap(await request(owner, "GET", path("PROJ1")))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", path("bad%20id!")))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", path("PROJ1", "?source=nope")))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", path("essentials", "?source=spiget"))
			)
		).toMatchSnapshot();
		versions = () =>
			Promise.reject(
				new ApiHttpError(
					404,
					"not_found",
					"Unknown Modrinth project or version"
				)
			);
		expect(
			await snap(await request(owner, "GET", path("PROJ1")))
		).toMatchSnapshot();
		versions = () => Promise.reject(modrinthDown());
		expect(
			await snap(await request(owner, "GET", path("PROJ1")))
		).toMatchSnapshot();
	});

	test("POST /:id/mods/install", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modrinth, "latestRelease", () => Promise.resolve("1.21.4"));
		let project: () => Promise<unknown> = () =>
			Promise.resolve({
				id: "PROJ1",
				projectTypes: ["plugin"],
				slug: "cool-mod",
				title: "Cool Mod",
			});
		stub(deps.modrinth, "project", () => project());
		let versions: () => Promise<unknown> = () =>
			Promise.resolve([modVersion()]);
		stub(deps.modrinth, "versions", () => versions());
		stub(deps.modrinth, "version", (id: string) =>
			Promise.resolve(
				modVersion(id === "OTHER" ? { id, projectId: "PROJ2" } : {})
			)
		);
		stub(deps.plugins, "planInstall", () =>
			Promise.reject(conflict("Plugin source unavailable", "plugin_source"))
		);
		stub(InstalledModRecord, "findOneAndUpdate", () => query({}));
		stub(InstalledModRecord, "find", () => query([]));
		const calls = agent(deps, { "fs.pull": () => ({}) });
		const install = (body: unknown, user = owner) =>
			request(user, "POST", `${BASE}/mods/install`, body, ORIGIN);
		expect(await snap(await install("{"))).toMatchSnapshot();
		expect(await snap(await install({}))).toMatchSnapshot();
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		expect(
			await snap(await install({ projectId: "PROJ1", versionId: "OTHER" }))
		).toMatchSnapshot();
		expect(
			await snap(await install({ projectId: "PROJ1", source: "hangar" }))
		).toMatchSnapshot();
		versions = () => Promise.resolve([]);
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		versions = () =>
			Promise.resolve([
				modVersion({
					files: [
						{
							filename: "evil.jar",
							primary: true,
							sha1: "b".repeat(40),
							size: 5,
							url: "https://evil.test/evil.jar",
						},
					],
				}),
			]);
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		project = () => Promise.reject(modrinthDown());
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		server = fakeServer();
		stub(deps.limits.files, "take", () => 4);
		expect(await snap(await install({ projectId: "PROJ1" }))).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});

	test("POST /:id/mods/remove", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modrinth, "latestRelease", () => Promise.resolve("1.21.4"));
		const removed: unknown[] = [];
		stub(InstalledModRecord, "deleteMany", (filter: unknown) => {
			removed.push(filter);
			return query({});
		});
		let remove: AgentHandler = () => ({});
		const calls = agent(deps, { "fs.delete": (params) => remove(params) });
		const post = (body: unknown) =>
			request(owner, "POST", `${BASE}/mods/remove`, body, ORIGIN);
		expect(
			await snap(await post({ fileName: "../etc/passwd" }))
		).toMatchSnapshot();
		expect(
			await snap(await post({ fileName: "cool-mod-1.0.jar.disabled" }))
		).toMatchSnapshot();
		remove = () => {
			throw new RpcError("agent_offline", "gone");
		};
		expect(
			await snap(await post({ fileName: "cool-mod-1.0.jar" }))
		).toMatchSnapshot();
		remove = () => ({});
		stub(deps.limits.files, "take", () => 3);
		expect(
			await snap(await post({ fileName: "cool-mod-1.0.jar" }))
		).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
		expect(removed.length).toMatchSnapshot();
	});
});

describe("public", () => {
	const publicServer = (fields: Record<string, unknown> = {}) =>
		fakeServer({
			autoWake: { enabled: true },
			lastRunVersion: "1.21.4",
			publicStatus: { enabled: true, publicWake: true, showPlayerNames: true },
			status: "hibernated",
			subdomain: "castle",
			variables: { MOTD: "Welcome", TYPE: "PAPER" },
			...fields,
		});

	test("GET status and badge: label, query, cache headers, rate limit", async () => {
		const { request } = createTestApp();
		let found: unknown = publicServer();
		const finds = stub(GameServer, "findOne", () => query(found));
		const status = "/api/public/servers/castle";
		expect(await snap(await request(null, "GET", status))).toMatchSnapshot();
		// Cached: no second lookup.
		expect(await snap(await request(null, "GET", status))).toMatchSnapshot();
		expect(finds).toHaveBeenCalledTimes(1);
		expect(
			await snap(await request(null, "GET", `${status}/badge.svg`))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(null, "GET", `${status}/badge.svg?style=plastic`)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", `${status}/badge.svg?style=bad`))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					null,
					"GET",
					"/api/public/servers/Bad_Label!/badge.svg?style=bad"
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", "/api/public/servers/Bad_Label!"))
		).toMatchSnapshot();
		found = null;
		expect(
			await snap(await request(null, "GET", "/api/public/servers/nobody"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(null, "GET", "/api/public/servers/nobody/badge.svg")
			)
		).toMatchSnapshot();
		found = publicServer({
			powerState: "running",
			status: "active",
			subdomain: "online",
		});
		expect(
			await snap(await request(null, "GET", "/api/public/servers/online"))
		).toMatchSnapshot();
		stub(TokenBucketLimiter.prototype, "take", () => 9);
		expect(await snap(await request(null, "GET", status))).toMatchSnapshot();
		expect(
			await snap(await request(null, "GET", `${status}/badge.svg`))
		).toMatchSnapshot();
		expect(
			await snap(await request(null, "POST", `${status}/wake`, {}, ORIGIN))
		).toMatchSnapshot();
	});

	/** A fresh app per test: the per-IP wake limit allows few wakes an hour. */
	function wakeApp() {
		const { deps, request } = createTestApp({
			config: { turnstile: { secretKey: "secret", siteKey: "site" } },
		});
		const state: {
			cancel: () => Promise<unknown>;
			found: unknown;
			pending: boolean;
		} = {
			cancel: () => Promise.resolve(0),
			found: publicServer(),
			pending: false,
		};
		stub(GameServer, "findOne", () => query(state.found));
		stub(deps.queue, "hasPendingJob", () => Promise.resolve(state.pending));
		stub(deps.queue, "cancelQueued", () => state.cancel());
		const enqueued = stub(deps.queue, "enqueue", () =>
			Promise.resolve({ id: "job-1" })
		);
		stub(deps.store, "update", () => Promise.resolve(state.found));
		const wake = (label: string, body: unknown) =>
			request(null, "POST", `/api/public/servers/${label}/wake`, body, ORIGIN);
		return { deps, enqueued, state, wake };
	}

	test("POST wake: order of checks, turnstile", async () => {
		const { deps, state, wake } = wakeApp();
		expect(await snap(await wake("Bad_Label!", "{"))).toMatchSnapshot();
		expect(await snap(await wake("castle", "{"))).toMatchSnapshot();
		// Turnstile on, no token: refused before the server lookup.
		expect(await snap(await wake("castle", {}))).toMatchSnapshot();
		const verify = stub(deps.turnstile, "assert", () => Promise.resolve());
		const token = { turnstileToken: "token-1" };
		state.found = null;
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.found = publicServer({ status: "waking" });
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.found = publicServer();
		state.pending = true;
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		expect(verify.mock.calls).toMatchSnapshot();
	});

	test("POST wake: every answer", async () => {
		const { deps, enqueued, state, wake } = wakeApp();
		const verify = stub(deps.turnstile, "assert", () => Promise.resolve());
		const token = { turnstileToken: "token-1" };
		state.found = publicServer({ status: "active" });
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.found = publicServer({ autoWake: { enabled: false } });
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.found = publicServer();
		state.cancel = () => Promise.reject(conflict("Busy right now", "busy"));
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.cancel = () => Promise.reject(new Error("boom"));
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		state.cancel = () => Promise.resolve(0);
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		stub(deps.limits.wake, "take", () => 30);
		expect(await snap(await wake("castle", token))).toMatchSnapshot();
		expect(enqueued).toHaveBeenCalledTimes(1);
		expect(verify.mock.calls).toMatchSnapshot();
	});
});

const worlds = (active = "world") => ({
	active,
	worlds: [
		{
			active: active === "world",
			dimensionPaths: ["world_nether", "world_the_end"],
			name: "world",
			path: "world",
			seed: null,
			sizeBytes: null,
		},
		{
			active: active === "creative",
			dimensionPaths: [],
			name: "creative",
			path: "creative",
			seed: "42",
			sizeBytes: null,
		},
	],
});

describe("game-content versions", () => {
	test("GET /:id/version", async () => {
		const { request } = createTestApp();
		expect(
			await snap(await request(owner, "GET", `${BASE}/version`))
		).toMatchSnapshot();
		server = fakeServer({ lastRunVersion: "1.21.1", variables: {} });
		expect(
			await snap(await request(owner, "GET", `${BASE}/version`))
		).toMatchSnapshot();
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(
			await snap(await request(owner, "GET", `${BASE}/version`))
		).toMatchSnapshot();
		server = fakeServer();
		membership = { permissions: ["console.read"], userId: member.id };
		expect(
			await snap(await request(member, "GET", `${BASE}/version`))
		).toMatchSnapshot();
	});

	test("POST /:id/version", async () => {
		const { deps, request } = createTestApp();
		let list: () => Promise<unknown> = () =>
			Promise.resolve({
				latest: "1.21.4",
				versions: [{ version: "1.21.1" }, { version: "1.21.4" }],
			});
		stub(deps.versions, "list", () => list());
		stub(deps.store, "update", () => Promise.resolve(server));
		stub(InstalledModRecord, "find", () =>
			query([
				{ path: "plugins/a.jar", title: "A", versionId: "VA" },
				{ path: "plugins/b.jar", title: "B", versionId: "VB" },
				{ path: "plugins/c.jar", title: "C", versionId: "VC" },
			])
		);
		stub(deps.modrinth, "version", (id: string) =>
			id === "VB"
				? Promise.reject(new Error("unknown"))
				: Promise.resolve(
						modVersion({
							gameVersions: id === "VA" ? ["1.20.1"] : ["1.21.1"],
							id,
						})
					)
		);
		stub(deps.offsite, "recordCreated", () => Promise.resolve({}));
		let connected = false;
		const calls: unknown[] = [];
		stub(deps.hub, "isConnected", () => connected);
		stub(deps.hub, "hasFeature", () => true);
		stub(deps.hub, "featuresOf", () => []);
		stub(
			deps.hub,
			"call",
			(_id: string, method: string, params: unknown, options?: unknown) => {
				calls.push([method, maskDigests(params), options ?? null]);
				if (method === "backup.create") {
					return Promise.resolve({
						createdAt: NOW.toISOString(),
						id: "safety-1",
						name: (params as { name: string }).name,
						sizeBytes: 1,
						status: "ready",
					});
				}
				return Promise.resolve({});
			}
		);
		const post = (body: unknown, user = owner) =>
			request(user, "POST", `${BASE}/version`, body, ORIGIN);
		const input = { backup: false, type: "PAPER", version: "1.21.1" };
		membership = { permissions: ["settings"], userId: member.id };
		expect(await snap(await post(input, member))).toMatchSnapshot();
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(await snap(await post(input))).toMatchSnapshot();
		server = fakeServer({ eula: undefined });
		expect(await snap(await post(input))).toMatchSnapshot();
		server = fakeServer();
		expect(await snap(await post("{"))).toMatchSnapshot();
		expect(
			await snap(await post({ ...input, version: "1.2" }))
		).toMatchSnapshot();
		expect(
			await snap(await post({ ...input, version: "1.21.9" }))
		).toMatchSnapshot();
		server = fakeServer({ lastRunVersion: "1.21.4" });
		expect(await snap(await post(input))).toMatchSnapshot();
		expect(
			await snap(await post({ ...input, backup: true, confirmDowngrade: true }))
		).toMatchSnapshot();
		expect(
			await snap(await post({ ...input, confirmDowngrade: true }))
		).toMatchSnapshot();
		server = fakeServer();
		list = () => Promise.reject(new Error("catalog down"));
		expect(
			await snap(await post({ ...input, version: "latest" }))
		).toMatchSnapshot();
		list = () =>
			Promise.resolve({
				latest: "1.21.4",
				versions: [{ version: "1.21.1" }, { version: "1.21.4" }],
			});
		connected = true;
		expect(
			await snap(await post({ ...input, backup: true, version: "LATEST" }))
		).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});
});

describe("game-content worlds", () => {
	test("access checks and GET /:id/worlds", async () => {
		const { deps, request } = createTestApp();
		let connected = false;
		let features = false;
		stub(deps.hub, "isConnected", () => connected);
		stub(deps.hub, "hasFeature", () => features);
		const calls: unknown[] = [];
		let list: () => Promise<unknown> = () => Promise.resolve(worlds());
		stub(
			deps.hub,
			"call",
			(_id: string, method: string, params: unknown, options?: unknown) => {
				calls.push([method, maskDigests(params), options ?? null]);
				return list();
			}
		);
		const path = `${BASE}/worlds`;
		expect(
			await snap(await request(owner, "GET", "/api/servers/nope/worlds"))
		).toMatchSnapshot();
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		server = fakeServer();
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		connected = true;
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		features = true;
		expect(
			await snap(await request(owner, "GET", `${path}?sizes=maybe`))
		).toMatchSnapshot();
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${path}?sizes=true`))
		).toMatchSnapshot();
		list = () => Promise.reject(new RpcError("timeout", "too slow"));
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		membership = { permissions: ["console.read"], userId: member.id };
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});

	test("POST activate, reset, import: body first, then access, stop and start again", async () => {
		const { deps, request } = createTestApp();
		stub(deps.store, "update", () => Promise.resolve(server));
		stub(deps.offsite, "recordCreated", () => Promise.resolve({}));
		let state = "stopped";
		let run: AgentHandler = () => worlds();
		const calls = agent(deps, {
			"backup.create": (params) => ({
				createdAt: NOW.toISOString(),
				id: "safety-1",
				name: (params as { name: string }).name,
				sizeBytes: 1,
				status: "ready",
			}),
			"config.apply": () => ({}),
			"power.start": () => ({}),
			"power.stop": () => {
				state = "stopped";
				return {};
			},
			"status.get": () => ({ state }),
			"world.activate": (params) => run(params),
			"world.import": (params) => run(params),
			"world.reset": (params) => run(params),
		});
		const post = (route: string, body: unknown, user = owner) =>
			request(user, "POST", `${BASE}/worlds/${route}`, body, ORIGIN);
		// Bad body from a stranger: the body is read before access.
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`/api/servers/${OTHER_SERVER_ID}/worlds/activate`,
					"{",
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`/api/servers/${OTHER_SERVER_ID}/worlds/activate`,
					{ name: "creative" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(await post("activate", { name: "../bad" }))
		).toMatchSnapshot();
		membership = { permissions: ["files.write"], userId: member.id };
		expect(
			await snap(await post("activate", { name: "creative" }, member))
		).toMatchSnapshot();
		membership = null;
		server = fakeServer({ eula: undefined });
		expect(
			await snap(await post("activate", { backup: false, name: "creative" }))
		).toMatchSnapshot();
		server = fakeServer();
		expect(
			await snap(await post("activate", { backup: false, name: "world" }))
		).toMatchSnapshot();
		run = () => worlds("creative");
		expect(
			await snap(await post("activate", { name: "creative" }))
		).toMatchSnapshot();
		// Running game: stopped, the change fails, started again; the agent error answers.
		state = "running";
		run = () => {
			throw new RpcError("not_found", "no such world");
		};
		expect(
			await snap(await post("activate", { backup: false, name: "creative" }))
		).toMatchSnapshot();
		state = "running";
		run = () => worlds();
		expect(
			await snap(await post("reset", { backup: false, seed: "7" }))
		).toMatchSnapshot();
		expect(
			await snap(await post("reset", { backup: false, name: "creative" }))
		).toMatchSnapshot();
		expect(
			await snap(
				await post("import", {
					backup: false,
					name: "Imported",
					path: "uploads/world.zip",
				})
			)
		).toMatchSnapshot();
		expect(await snap(await post("import", { name: "x" }))).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});

	test("POST download and DELETE a world", async () => {
		const { deps, request } = createTestApp();
		let mkdir: AgentHandler = () => ({});
		let remove: AgentHandler = () => worlds();
		const calls = agent(deps, {
			"fs.compress": () => ({}),
			"fs.mkdir": (params) => mkdir(params),
			"world.delete": (params) => remove(params),
			"world.list": () => worlds(),
		});
		const download = (body: unknown, user = owner) =>
			request(user, "POST", `${BASE}/worlds/download`, body, ORIGIN);
		membership = { permissions: ["files.read"], userId: member.id };
		expect(
			await snap(await download({ name: "world" }, member))
		).toMatchSnapshot();
		membership = null;
		expect(await snap(await download({ name: "nope" }))).toMatchSnapshot();
		expect(await snap(await download({ name: "../x" }))).toMatchSnapshot();
		expect(await snap(await download({ name: "world" }))).toMatchSnapshot();
		mkdir = () => {
			throw new RpcError("already_exists", "exists");
		};
		expect(await snap(await download({ name: "creative" }))).toMatchSnapshot();
		mkdir = () => {
			// A code the agent protocol does not list (answered as a 502).
			throw new RpcError("permission_denied" as never, "denied");
		};
		expect(await snap(await download({ name: "creative" }))).toMatchSnapshot();
		const del = (name: string) =>
			request(owner, "DELETE", `${BASE}/worlds/${name}`, undefined, ORIGIN);
		expect(await snap(await del("creative"))).toMatchSnapshot();
		expect(await snap(await del("My%2520World"))).toMatchSnapshot();
		expect(await snap(await del("..%252Fx"))).toMatchSnapshot();
		expect(await snap(await del("bad%25zz"))).toMatchSnapshot();
		remove = () => {
			throw new RpcError("conflict" as never, "world is active");
		};
		expect(await snap(await del("world"))).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});
});

describe("game-content modpacks", () => {
	const packVersion = (fields: Record<string, unknown> = {}) => ({
		gameVersion: "1.21.1",
		id: "PV1",
		loader: "fabric",
		minMemoryMb: 1024,
		name: "Pack 1.0",
		publishedAt: null,
		recommendedMemoryMb: null,
		sizeBytes: null,
		type: "release",
		...fields,
	});

	test("GET search and versions", async () => {
		const { deps, request } = createTestApp();
		stub(deps.modpacks, "search", (q: unknown) =>
			Promise.resolve({
				hits: [],
				limit: 20,
				offset: 0,
				query: q,
				source: "modrinth",
				totalHits: 0,
			})
		);
		let versions: () => Promise<unknown> = () =>
			Promise.resolve([packVersion()]);
		const versionCalls = stub(deps.modpacks, "versions", () => versions());
		expect(
			await snap(
				await request(owner, "GET", `${BASE}/modpacks/search?query=sky`)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", `${BASE}/modpacks/search?limit=500`)
			)
		).toMatchSnapshot();
		server = fakeServer({ gameId: "cs2", variables: {} });
		expect(
			await snap(await request(owner, "GET", `${BASE}/modpacks/search`))
		).toMatchSnapshot();
		server = fakeServer();
		expect(
			await snap(
				await request(owner, "GET", `${BASE}/modpacks/nope/pack/versions`)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"GET",
					`${BASE}/modpacks/modrinth/my%2520pack/versions`
				)
			)
		).toMatchSnapshot();
		versions = () => Promise.reject(modrinthDown());
		expect(
			await snap(
				await request(owner, "GET", `${BASE}/modpacks/ftb/96/versions`)
			)
		).toMatchSnapshot();
		membership = { permissions: ["files.write"], userId: member.id };
		expect(
			await snap(await request(member, "GET", `${BASE}/modpacks/search`))
		).toMatchSnapshot();
		expect(versionCalls.mock.calls).toMatchSnapshot();
	});

	test("POST preflight and install", async () => {
		const { deps, request } = createTestApp();
		let version: () => Promise<unknown> = () => Promise.resolve(packVersion());
		stub(deps.modpacks, "resolveVersion", () => version());
		stub(deps.store, "update", () => Promise.resolve(server));
		stub(deps.offsite, "recordCreated", () => Promise.resolve({}));
		let connected = false;
		const calls: unknown[] = [];
		stub(deps.hub, "isConnected", () => connected);
		stub(deps.hub, "hasFeature", () => true);
		stub(deps.hub, "featuresOf", () => []);
		stub(
			deps.hub,
			"call",
			(_id: string, method: string, params: unknown, options?: unknown) => {
				calls.push([method, maskDigests(params), options ?? null]);
				if (method === "backup.create") {
					return Promise.resolve({
						createdAt: NOW.toISOString(),
						id: "safety-1",
						name: (params as { name: string }).name,
						sizeBytes: 1,
						status: "ready",
					});
				}
				return Promise.resolve({});
			}
		);
		const input = { packId: "cobblemon", source: "modrinth" };
		const preflight = (body: unknown) =>
			request(owner, "POST", `${BASE}/modpacks/preflight`, body, ORIGIN);
		const install = (body: unknown, user = owner) =>
			request(user, "POST", `${BASE}/modpacks/install`, body, ORIGIN);
		expect(await snap(await preflight(input))).toMatchSnapshot();
		expect(
			await snap(await preflight({ packId: "x y", source: "ftb" }))
		).toMatchSnapshot();
		version = () => Promise.resolve(packVersion({ minMemoryMb: 999_999 }));
		expect(await snap(await preflight(input))).toMatchSnapshot();
		membership = { permissions: ["mods"], userId: member.id };
		expect(await snap(await install(input, member))).toMatchSnapshot();
		membership = null;
		server = fakeServer({ eula: undefined });
		expect(await snap(await install(input))).toMatchSnapshot();
		server = fakeServer();
		expect(await snap(await install("{"))).toMatchSnapshot();
		expect(await snap(await install(input))).toMatchSnapshot();
		connected = true;
		expect(await snap(await install(input))).toMatchSnapshot();
		version = () => Promise.resolve(packVersion());
		expect(
			await snap(await install({ ...input, backup: false, wipeData: true }))
		).toMatchSnapshot();
		expect(
			await snap(await install({ ...input, versionId: "PV1" }))
		).toMatchSnapshot();
		version = () => Promise.reject(modrinthDown());
		expect(await snap(await install(input))).toMatchSnapshot();
		expect(calls).toMatchSnapshot();
	});
});

describe("server-network", () => {
	test("GET /:id/sftp: no access, read only member, owner", async () => {
		const { request } = createTestApp();
		let credential: unknown = null;
		stub(SftpCredential, "findOne", () => query(credential));
		const path = `${BASE}/sftp`;
		expect(
			await snap(await request(owner, "GET", "/api/servers/nope/sftp"))
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "GET", `/api/servers/${OTHER_SERVER_ID}/sftp`)
			)
		).toMatchSnapshot();
		// A member without files.read: 403.
		membership = { permissions: ["console.read"], userId: member.id };
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		// files.read but not files.write: readOnly true.
		membership = { permissions: ["files.read"], userId: member.id };
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		membership = {
			permissions: ["files.read", "files.write"],
			userId: member.id,
		};
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		credential = { sftpId: "abc123", userId: owner.id };
		server = fakeServer({ status: "hibernated" });
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
	});

	test("GET /:id/metrics", async () => {
		const { deps, request } = createTestApp();
		const queries = stub(
			deps.metrics,
			"query",
			(_server: unknown, range: string, series: unknown) =>
				Promise.resolve({ points: [], range, series })
		);
		const path = `${BASE}/metrics`;
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${path}?range=7d&series=cpu`))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${path}?range=1y`))
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "GET", `${path}?series=nope`))
		).toMatchSnapshot();
		membership = { permissions: ["files.read"], userId: member.id };
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		expect(queries.mock.calls.map((call) => call.slice(1))).toMatchSnapshot();
	});

	test("custom domains without a DNS zone", async () => {
		const { request } = createTestApp();
		const path = `${BASE}/domains`;
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", path, { host: "mc.example.com" }, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(await request(owner, "POST", path, "{", ORIGIN))
		).toMatchSnapshot();
	});

	test("custom domains: list, add, verify, remove", async () => {
		const { deps, request } = createTestApp({
			config: { dnsZone: "play.test" },
		});
		const domain = (host: string, status = "pending") => ({
			createdAt: NOW,
			failures: 0,
			host,
			lastCheckedAt: null,
			lastError: null,
			status,
			verifiedAt: null,
		});
		let updated: unknown = fakeServer({
			customDomains: [domain("mc.example.com")],
		});
		const added = stub(deps.domains, "add", () => Promise.resolve(updated));
		stub(deps.domains, "verify", () => Promise.resolve(updated));
		let remove: () => Promise<unknown> = () => Promise.resolve(updated);
		const removed = stub(deps.domains, "remove", () => remove());
		const path = `${BASE}/domains`;
		server = fakeServer({
			customDomains: [domain("mc.example.com", "active")],
			subdomain: "castle",
		});
		expect(await snap(await request(owner, "GET", path))).toMatchSnapshot();
		membership = { permissions: ["files.write"], userId: member.id };
		expect(await snap(await request(member, "GET", path))).toMatchSnapshot();
		membership = null;
		expect(
			await snap(
				await request(owner, "POST", path, { host: "mc.example.com" }, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", path, { host: "not a host" }, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					path,
					{ host: "other.example.com" },
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${path}/mc.example.com/verify`,
					{},
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${path}/other.example.com/verify`,
					{},
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(owner, "POST", `${path}/bad%25zz/verify`, {}, ORIGIN)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"POST",
					`${path}/not%20a%20host/verify`,
					{},
					ORIGIN
				)
			)
		).toMatchSnapshot();
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${path}/mc.example.com`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		remove = () => Promise.reject(conflict("Not yours", "domain_taken"));
		expect(
			await snap(
				await request(
					owner,
					"DELETE",
					`${path}/mc.example.com`,
					undefined,
					ORIGIN
				)
			)
		).toMatchSnapshot();
		updated = fakeServer({ customDomains: [] });
		expect(
			await snap(
				await request(owner, "POST", path, { host: "mc.example.com" }, ORIGIN)
			)
		).toMatchSnapshot();
		expect(added.mock.calls.map((call) => call[1])).toMatchSnapshot();
		expect(removed.mock.calls.map((call) => call[1])).toMatchSnapshot();
	});
});
