import { describe, expect, spyOn, test } from "bun:test";
import { toObjectId } from "@alchemy/db/ids";
import { GameServer } from "@alchemy/db/models/game-server.model";
import {
	API_KEY_RATE_LIMIT_MAX_REQUESTS,
	API_KEY_RATE_LIMIT_WINDOW_MS,
	type CreateApiKeyResponse,
} from "@alchemy/shared/api-keys";
import { PERMISSIONS } from "@alchemy/shared/permissions";
import mongoose from "mongoose";

import { secondsUntil } from "../src/services/api-key-window";
import { type ApiKeyAuth, ApiKeyService } from "../src/services/api-keys";
import {
	createGameServer,
	createTestApp,
	createUser,
	realAuth,
	type TestUser,
} from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";

/**
 * What a request with an API key is told: how many it may send in a minute
 * (#195), that a check which failed is not a wrong key (#196), and why an
 * empty change of a key is refused (#197).
 */

const itMongo = registerMongoSuite({
	collections: ["user", "apikey"],
	models: [GameServer],
});

const MAX = API_KEY_RATE_LIMIT_MAX_REQUESTS;

type TestApp = ReturnType<typeof createTestApp>;

interface ErrorBody {
	error: { code: string; details?: unknown; message: string };
}

interface KeyRow {
	rateWindow?: { count: number; endsAt: Date };
	requestCount: number;
}

async function newKey(app: TestApp, user: TestUser) {
	const response = await app.request(user, "POST", "/api/account/api-keys", {
		name: "script",
		scope: { permissions: [...PERMISSIONS], serverIds: "*" },
	});
	const { apiKey, key } = (await response.json()) as CreateApiKeyResponse;
	return { headers: { authorization: `Bearer ${key}` }, id: apiKey.id, key };
}

const rows = () => mongoose.connection.collection("apikey");

async function setRow(keyId: string, fields: Record<string, unknown>) {
	await rows().updateOne({ _id: toObjectId(keyId) }, { $set: fields });
}

async function readRow(keyId: string): Promise<KeyRow> {
	const row = await rows().findOne({ _id: toObjectId(keyId) });
	return row as unknown as KeyRow;
}

/** A window that is still open, with `count` requests in it. */
const openWindow = (count: number) => ({
	rateWindow: { count, endsAt: new Date(Date.now() + 30_000) },
});

describe("API key rate limit (#195)", () => {
	test("the time to wait is between one second and one window", () => {
		const now = 1_000_000;
		expect(secondsUntil(new Date(now + 1), now)).toBe(1);
		expect(secondsUntil(new Date(now + 12_001), now)).toBe(13);
		expect(secondsUntil(new Date(now - 5000), now)).toBe(1);
		expect(secondsUntil(new Date(now + 10 * 60_000), now)).toBe(60);
	});

	itMongo("a key that never pauses is served minute after minute", async () => {
		const app = createTestApp();
		const user = await createUser("steady");
		const { headers, id } = await newKey(app, user);
		for (let minute = 0; minute < 3; minute += 1) {
			// The minute is nearly full, and the last request was just now.
			await setRow(id, openWindow(MAX - 1));
			const last = await app.request(
				null,
				"GET",
				"/api/servers",
				undefined,
				headers
			);
			expect(last.status).toBe(200);
			const over = await app.request(
				null,
				"GET",
				"/api/servers",
				undefined,
				headers
			);
			expect(over.status).toBe(429);
			// The minute ends: the next request is the first of a new one.
			await setRow(id, {
				rateWindow: { count: MAX + 1, endsAt: new Date(Date.now() - 1) },
			});
			const next = await app.request(
				null,
				"GET",
				"/api/servers",
				undefined,
				headers
			);
			expect(next.status).toBe(200);
			const { rateWindow } = await readRow(id);
			expect(rateWindow?.count).toBe(1);
			const left = (rateWindow?.endsAt.getTime() ?? 0) - Date.now();
			expect(left).toBeGreaterThan(0);
			expect(left).toBeLessThanOrEqual(API_KEY_RATE_LIMIT_WINDOW_MS + 1000);
		}
	});

	itMongo("a key with a high old count works at once", async () => {
		const app = createTestApp();
		const user = await createUser("stuck");
		const { headers, id } = await newKey(app, user);
		// How the plugin left a key that ran into its limiter.
		await setRow(id, {
			lastRequest: new Date(),
			rateLimitEnabled: true,
			rateLimitMax: MAX,
			rateLimitTimeWindow: API_KEY_RATE_LIMIT_WINDOW_MS,
			requestCount: 50_000,
		});
		const response = await app.request(
			null,
			"GET",
			"/api/servers",
			undefined,
			headers
		);
		expect(response.status).toBe(200);
		expect((await readRow(id)).rateWindow?.count).toBe(1);
	});

	itMongo("every route that takes a key answers 429 with a wait", async () => {
		const app = createTestApp();
		const user = await createUser("over");
		const server = await createGameServer(user.id);
		const path = `/api/servers/${server._id.toString()}`;
		const { headers, id } = await newKey(app, user);
		await setRow(id, openWindow(MAX));
		const calls: [method: string, path: string, body?: unknown][] = [
			["GET", "/api/servers"],
			["GET", path],
			["GET", `${path}/jobs`],
			["POST", `${path}/power`, { action: "start" }],
			["POST", "/api/ws-ticket", { serverId: server._id.toString() }],
			["GET", `${path}/ws`],
		];
		for (const [method, route, body] of calls) {
			const response = await app.request(null, method, route, body, {
				...headers,
				...(route.endsWith("/ws") ? { upgrade: "websocket" } : {}),
			});
			expect([route, response.status]).toEqual([route, 429]);
			const wait = Number(response.headers.get("retry-after"));
			expect(wait).toBeGreaterThanOrEqual(1);
			expect(wait).toBeLessThanOrEqual(30);
			const { error } = (await response.json()) as ErrorBody;
			expect(error.code).toBe("rate_limited");
			expect(error.details).toEqual({ retryAfterSeconds: wait });
		}
	});

	itMongo("requests at the same time share the places left", async () => {
		const app = createTestApp();
		const user = await createUser("parallel");
		const { id, key } = await newKey(app, user);
		await setRow(id, openWindow(MAX - 10));
		const answers = await Promise.all(
			Array.from({ length: 25 }, () => app.deps.apiKeys.verify(key))
		);
		expect(answers.filter((answer) => answer.ok)).toHaveLength(10);
		expect(
			answers.filter((answer) => !answer.ok && answer.reason === "rate_limited")
		).toHaveLength(15);
	});

	itMongo("the first requests of a key start one window together", async () => {
		const app = createTestApp();
		const user = await createUser("first");
		const { id, key } = await newKey(app, user);
		const answers = await Promise.all(
			Array.from({ length: 12 }, () => app.deps.apiKeys.verify(key))
		);
		expect(answers.every((answer) => answer.ok)).toBe(true);
		expect((await readRow(id)).rateWindow?.count).toBe(12);
	});

	itMongo("a restart keeps the count, and keys do not share it", async () => {
		const app = createTestApp();
		const user = await createUser("restart");
		const full = await newKey(app, user);
		const other = await newKey(app, user);
		await setRow(full.id, openWindow(MAX - 1));
		expect((await app.deps.apiKeys.verify(full.key)).ok).toBe(true);
		const restarted = createTestApp();
		expect(await restarted.deps.apiKeys.verify(full.key)).toMatchObject({
			ok: false,
			reason: "rate_limited",
		});
		expect((await restarted.deps.apiKeys.verify(other.key)).ok).toBe(true);
	});
});

/** A sign-in package that answers `code`, over a table that holds `stored`. */
function fakeAuth(
	code: string,
	stored: () => Promise<Record<string, unknown>[]>
): ApiKeyAuth {
	return {
		$context: Promise.resolve({ adapter: { findMany: stored } }),
		api: {
			verifyApiKey: () =>
				Promise.resolve({ error: { code }, key: null, valid: false }),
		},
	} as unknown as ApiKeyAuth;
}

describe("a key check that failed (#196)", () => {
	const HOUR = 60 * 60_000;
	const verify = (
		code: string,
		stored: () => Promise<Record<string, unknown>[]>
	) => new ApiKeyService(() => fakeAuth(code, stored)).verify("agc_x");

	test("a key that is not stored, off or expired is invalid", async () => {
		const invalid = { ok: false, reason: "invalid" } as const;
		const none = () => Promise.resolve([]);
		expect(await verify("INVALID_API_KEY", none)).toEqual(invalid);
		expect(await verify("KEY_DISABLED", none)).toEqual(invalid);
		expect(await verify("KEY_EXPIRED", none)).toEqual(invalid);
		expect(
			await verify("INVALID_API_KEY", () =>
				Promise.resolve([{ enabled: false }])
			)
		).toEqual(invalid);
		expect(
			await verify("INVALID_API_KEY", () =>
				Promise.resolve([
					{ enabled: true, expiresAt: new Date(Date.now() - HOUR) },
				])
			)
		).toEqual(invalid);
	});

	test("a stored key called unknown, or no answer at all, is unavailable", async () => {
		const unavailable = { ok: false, reason: "unavailable" } as const;
		expect(
			await verify("INVALID_API_KEY", () =>
				Promise.resolve([
					{ enabled: true, expiresAt: new Date(Date.now() + HOUR) },
				])
			)
		).toEqual(unavailable);
		expect(
			await verify("INVALID_API_KEY", () =>
				Promise.reject(new Error("no database"))
			)
		).toEqual(unavailable);
		const throwing = new ApiKeyService(() => {
			throw new Error("no sign-in package");
		});
		expect(await throwing.verify("agc_x")).toEqual(unavailable);
	});

	itMongo("answers 503 with a retry hint, unknown stays 401", async () => {
		const app = createTestApp();
		const user = await createUser("blip");
		const server = await createGameServer(user.id);
		const socket = `/api/servers/${server._id.toString()}/ws`;
		const { headers } = await newKey(app, user);
		const unknown = { authorization: `Bearer agc_${"x".repeat(48)}` };
		const { adapter } = await (
			realAuth(app.deps.config) as unknown as {
				$context: Promise<{
					adapter: { findOne: (...args: unknown[]) => Promise<unknown> };
				}>;
			}
		).$context;
		// The sign-in package swallows this and calls the key unknown.
		const blip = spyOn(adapter, "findOne").mockImplementation(() =>
			Promise.reject(new Error("connection reset"))
		);
		const call = (path: string, sent: Record<string, string>) =>
			app.request(null, "GET", path, undefined, {
				...sent,
				upgrade: "websocket",
			});
		try {
			for (const path of ["/api/servers", socket]) {
				const failed = await call(path, headers);
				expect([path, failed.status]).toEqual([path, 503]);
				expect(failed.headers.get("retry-after")).toBe("5");
				const { error } = (await failed.json()) as ErrorBody;
				expect(error.code).toBe("unavailable");
				expect((await call(path, unknown)).status).toBe(401);
			}
			expect(blip).toHaveBeenCalled();
		} finally {
			blip.mockRestore();
		}
		expect((await call("/api/servers", headers)).status).toBe(200);
		expect((await call("/api/servers", unknown)).status).toBe(401);
	});

	itMongo("a key that is switched off or expired answers 401", async () => {
		const app = createTestApp();
		const user = await createUser("off");
		const off = await newKey(app, user);
		const expired = await newKey(app, user);
		await setRow(off.id, { enabled: false });
		await setRow(expired.id, { expiresAt: new Date(Date.now() - HOUR) });
		for (const { headers } of [off, expired]) {
			const response = await app.request(
				null,
				"GET",
				"/api/servers",
				undefined,
				headers
			);
			expect(response.status).toBe(401);
		}
	});
});

describe("an empty change of a key (#197)", () => {
	itMongo("answers 400 with the reason and changes nothing", async () => {
		const app = createTestApp();
		const user = await createUser("editor");
		const { id } = await newKey(app, user);
		const path = `/api/account/api-keys/${id}`;
		for (const body of [{}, { colour: "red" }]) {
			const response = await app.request(user, "PATCH", path, body);
			expect(response.status).toBe(400);
			const { error } = (await response.json()) as ErrorBody;
			expect(error.code).toBe("bad_request");
			expect(JSON.stringify(error)).toContain(
				"Send at least one of name, enabled or scope"
			);
		}
		const off = await app.request(user, "PATCH", path, { enabled: false });
		expect(off.status).toBe(200);
		expect(await off.json()).toMatchObject({ enabled: false, name: "script" });
	});
});
