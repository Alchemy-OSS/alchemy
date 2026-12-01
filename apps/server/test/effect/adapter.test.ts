import {
	afterEach,
	beforeEach,
	describe,
	expect,
	type Mock,
	spyOn,
	test,
} from "bun:test";
import { AccountDeletion } from "@alchemy/db/models/account-deletion.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { CLIENT_CAPABILITIES_HEADER } from "@alchemy/shared/api";
import { Effect } from "effect";
import { log } from "evlog";
import { Hono } from "hono";
import { z } from "zod";

import {
	type ApiFailure,
	attempt,
	Conflict,
	Forbidden,
	NotFound,
	PaymentRequired,
	RateLimited,
	Unauthorized,
	UpstreamFailure,
	ValidationError,
} from "../../src/effect/errors";
import {
	assertServerRoutes,
	CLIENT_CLOSED_STATUS,
	CurrentServer,
	CurrentUser,
	effectRoutes,
	HonoContext,
	hasIdParam,
	jsonBody,
	routeParam,
} from "../../src/effect/hono";
import {
	appRuntimeFor,
	createAppRuntime,
	disposeAppRuntime,
} from "../../src/effect/runtime";
import { ServerConfig } from "../../src/effect/services";
import { currentActor } from "../../src/lib/actor-context";
import { currentClientCapabilities } from "../../src/lib/client-capabilities";
import {
	ApiHttpError,
	badRequest,
	conflict,
	forbidden,
	notFound,
	paymentRequired,
	serviceUnavailable,
	tooManyRequests,
	unauthorized,
} from "../../src/lib/errors";
import { requireUser } from "../../src/services/session";
import type { AppEnv } from "../../src/types";
import { createTestApp, type TestUser } from "../helpers/app";

const SERVER_ID = "507f1f77bcf86cd799439011";
const ORIGIN = { origin: "https://app.test" };
const owner: TestUser = {
	email: "owner@example.test",
	emailVerified: true,
	id: "user-owner",
	name: "owner",
};
const member: TestUser = { ...owner, email: "m@example.test", id: "user-m" };

function query<T>(value: T) {
	const chain = {
		exec: () => Promise.resolve(value),
		lean: () => chain,
		select: () => chain,
	};
	return chain;
}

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

let membership: Record<string, unknown> | null = null;

beforeEach(() => {
	membership = null;
	stub(AccountDeletion, "exists", () => query(null));
	stub(GameServer, "findById", (id: string) =>
		query(
			String(id) === SERVER_ID
				? {
						_id: { toString: () => SERVER_ID },
						gameId: "minecraft-java",
						status: "active",
						userId: owner.id,
					}
				: null
		)
	);
	stub(ServerMember, "findOne", () => query(membership));
});

afterEach(() => {
	for (const mock of mocks.splice(0)) {
		mock.mockRestore();
	}
});

/** Each tag next to the legacy error the Hono handlers threw. */
const FAILURES: Record<string, [ApiFailure, ApiHttpError]> = {
	conflict: [
		new Conflict({ code: "busy", message: "Busy" }),
		conflict("Busy", "busy"),
	],
	forbidden: [new Forbidden({ message: "No" }), forbidden("No")],
	gone: [
		new NotFound({
			code: "invite_invalid",
			details: { status: "revoked" },
			gone: true,
			message: "Revoked",
		}),
		new ApiHttpError(410, "invite_invalid", "Revoked", { status: "revoked" }),
	],
	"not-found": [new NotFound({ message: "Not found" }), notFound()],
	payment: [new PaymentRequired({ message: "Pay" }), paymentRequired("Pay")],
	"rate-limited": [
		new RateLimited({ retryAfterSeconds: 12 }),
		tooManyRequests(12),
	],
	unauthorized: [
		new Unauthorized({ message: "Sign in required" }),
		unauthorized(),
	],
	upstream: [
		new UpstreamFailure({ code: "unavailable", message: "Later", status: 503 }),
		serviceUnavailable("Later"),
	],
	validation: [
		new ValidationError({
			details: [{ message: "m", path: "p" }],
			message: "Bad",
		}),
		badRequest("Bad", [{ message: "m", path: "p" }]),
	],
};

function setup() {
	const testApp = createTestApp();
	const { app, deps } = testApp;
	const routes = effectRoutes(deps);
	const control: {
		aborted?: boolean;
		interrupted?: boolean;
		release?: () => void;
		started?: () => void;
		wrote?: boolean;
	} = {};

	app.get(
		"/api/_effect/ok",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const config = yield* ServerConfig;
				return c.json({ billingMode: config.billingMode, ok: true }, 201);
			})
		)
	);
	app.get(
		"/api/_effect/fail/:tag",
		routes.handle(
			Effect.gen(function* () {
				const tag = yield* routeParam("tag");
				const entry = FAILURES[tag];
				return yield* Effect.fail(
					entry ? entry[0] : new NotFound({ message: "?" })
				);
			})
		)
	);
	app.get("/api/_legacy/fail/:tag", (c) => {
		throw FAILURES[c.req.param("tag")]?.[1] ?? notFound("?");
	});
	app.get("/api/_effect/defect", routes.handle(Effect.die(new Error("kaput"))));
	app.get(
		"/api/_effect/thrown",
		routes.handle(
			attempt(() => Promise.reject(new TypeError("bug"))).pipe(
				Effect.as(new Response("unreachable"))
			)
		)
	);
	app.get(
		"/api/_effect/hang",
		routes.handle(
			Effect.gen(function* () {
				yield* attempt(
					(signal) =>
						new Promise<void>((resolve) => {
							signal.addEventListener("abort", () => {
								control.aborted = true;
								resolve();
							});
							control.started?.();
						})
				);
				yield* Effect.never;
				return new Response("unreachable");
			}).pipe(
				Effect.onInterrupt(() =>
					Effect.sync(() => {
						control.interrupted = true;
					})
				)
			)
		)
	);
	app.post(
		"/api/_effect/write",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				yield* attempt(
					() =>
						new Promise<void>((resolve) => {
							control.release = resolve;
							control.started?.();
						})
				);
				control.wrote = true;
				return c.json({ ok: true });
			})
		)
	);
	app.get(
		"/api/_effect/read-to-end",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				yield* attempt(
					() =>
						new Promise<void>((resolve) => {
							control.release = resolve;
							control.started?.();
						})
				);
				control.wrote = true;
				return c.json({ ok: true });
			}).pipe(
				Effect.onInterrupt(() =>
					Effect.sync(() => {
						control.interrupted = true;
					})
				)
			),
			{ runToEnd: true }
		)
	);
	app.get(
		"/api/_effect/capabilities",
		routes.handle(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				yield* attempt(() => new Promise((resolve) => setImmediate(resolve)));
				yield* Effect.yieldNow;
				yield* attempt(() => new Promise((resolve) => setTimeout(resolve, 5)));
				return c.json({ capabilities: [...currentClientCapabilities()] });
			})
		)
	);

	const signedIn = new Hono<AppEnv>();
	signedIn.use("*", requireUser(deps));
	signedIn.get(
		"/whoami",
		routes.user(
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const user = yield* CurrentUser;
				yield* Effect.yieldNow;
				return c.json({
					actor: currentActor()?.actorType ?? null,
					id: user.id,
				});
			})
		)
	);
	signedIn.post(
		"/servers/:id/echo",
		routes.server(
			"backups",
			Effect.gen(function* () {
				const c = yield* HonoContext;
				const { access, serverId } = yield* CurrentServer;
				const body = yield* jsonBody(z.object({ word: z.string() }));
				return c.json({ role: access.role, serverId, word: body.word });
			})
		)
	);
	// A server() route without `:id` (refused by `assertServerRoutes`).
	signedIn.post(
		"/servers/:serverId/no-id",
		routes.server("backups", Effect.succeed(new Response("unreachable")))
	);
	app.route("/api/_effect", signedIn);

	return { ...testApp, control };
}

async function render(response: Response) {
	return {
		body: await response.text(),
		retryAfter: response.headers.get("retry-after"),
		status: response.status,
	};
}

describe("effect route adapter", () => {
	test("success: the handler's response, app services provided", async () => {
		const { request } = setup();
		const response = await request(null, "GET", "/api/_effect/ok");
		expect(response.status).toBe(201);
		expect(await response.text()).toBe('{"billingMode":"disabled","ok":true}');
	});

	for (const tag of Object.keys(FAILURES)) {
		test(`failure ${tag}: same status, body and headers as the legacy error`, async () => {
			const { request } = setup();
			const effect = await render(
				await request(null, "GET", `/api/_effect/fail/${tag}`)
			);
			const legacy = await render(
				await request(null, "GET", `/api/_legacy/fail/${tag}`)
			);
			expect(effect).toEqual(legacy);
		});
	}

	test("rate limited answers carry Retry-After", async () => {
		const { request } = setup();
		const response = await request(
			null,
			"GET",
			"/api/_effect/fail/rate-limited"
		);
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("12");
	});

	test("defects: the generic 500, logged like an unhandled error", async () => {
		const { request } = setup();
		const logged = stub(log, "error", () => undefined);
		const died = await request(null, "GET", "/api/_effect/defect");
		expect(died.status).toBe(500);
		expect(await died.text()).toBe(
			'{"error":{"code":"internal","message":"Internal server error"}}'
		);
		const thrown = await request(null, "GET", "/api/_effect/thrown");
		expect(thrown.status).toBe(500);
		const events = logged.mock.calls.map(
			(call) => (call as unknown[])[0] as Record<string, unknown>
		);
		expect(events).toContainEqual(
			expect.objectContaining({
				error: "kaput",
				message: "unhandled error",
				path: "/api/_effect/defect",
				scope: "http",
			})
		);
		expect(events).toContainEqual(
			expect.objectContaining({ error: "bug", message: "unhandled error" })
		);
	});

	test("client abort interrupts a GET and aborts its promise signal", async () => {
		const { app, control } = setup();
		const started = new Promise<void>((resolve) => {
			control.started = resolve;
		});
		const controller = new AbortController();
		const pending = app.request("/api/_effect/hang", {
			signal: controller.signal,
		});
		await started;
		controller.abort();
		const response = await pending;
		expect(response.status).toBe(CLIENT_CLOSED_STATUS);
		expect(control.interrupted).toBe(true);
		expect(control.aborted).toBe(true);
	});

	test("client abort does not cut a write short", async () => {
		const { app, control } = setup();
		const started = new Promise<void>((resolve) => {
			control.started = resolve;
		});
		const controller = new AbortController();
		const pending = app.request("/api/_effect/write", {
			headers: ORIGIN,
			method: "POST",
			signal: controller.signal,
		});
		await started;
		controller.abort();
		control.release?.();
		const response = await pending;
		expect(response.status).toBe(200);
		expect(control.wrote).toBe(true);
	});

	test("a GET with runToEnd is not interrupted by a client abort", async () => {
		const { app, control } = setup();
		const started = new Promise<void>((resolve) => {
			control.started = resolve;
		});
		const controller = new AbortController();
		const pending = app.request("/api/_effect/read-to-end", {
			signal: controller.signal,
		});
		await started;
		controller.abort();
		// Give an interruption (if any) the chance to land before the release.
		await new Promise((resolve) => setTimeout(resolve, 10));
		control.release?.();
		const response = await pending;
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('{"ok":true}');
		expect(control.wrote).toBe(true);
		expect(control.interrupted).toBeUndefined();
	});

	test("server() without :id: refused at registration", () => {
		const { deps } = createTestApp();
		const routes = effectRoutes(deps);
		const handler = Effect.succeed(new Response("ok"));
		const good = new Hono<AppEnv>();
		good.get("/:id/things", routes.server("backups", handler));
		good.get("/:id", routes.server("backups", handler));
		good.get("/:id{[0-9a-f]{24}}/x", routes.server("backups", handler));
		// user() and handle() routes need no `:id`.
		good.get("/mine", routes.user(handler));
		good.get("/open", routes.handle(handler));
		expect(() => assertServerRoutes(good)).not.toThrow();
		for (const path of ["/:serverId/things", "/things", "/:id?/x", "/:idx/y"]) {
			const bad = new Hono<AppEnv>();
			bad.get(path, routes.server("backups", handler));
			expect(() => assertServerRoutes(bad)).toThrow(
				`routes.server() needs ":id" in its path: GET ${path}`
			);
		}
		expect(hasIdParam("/:id/backups/:backupId")).toBe(true);
		expect(hasIdParam("/:identity/x")).toBe(false);
	});

	test("server() without :id: a request fails loudly, serverFor is not called", async () => {
		const { request } = setup();
		const logged = stub(log, "error", () => undefined);
		const response = await request(
			owner,
			"POST",
			`/api/_effect/servers/${SERVER_ID}/no-id`,
			{},
			ORIGIN
		);
		expect(response.status).toBe(500);
		expect(await response.text()).toBe(
			'{"error":{"code":"internal","message":"Internal server error"}}'
		);
		expect(GameServer.findById).not.toHaveBeenCalled();
		const events = logged.mock.calls.map(
			(call) => (call as unknown[])[0] as Record<string, unknown>
		);
		expect(events).toContainEqual(
			expect.objectContaining({
				error: `routes.server() needs ":id" in its path: POST /api/_effect/servers/${SERVER_ID}/no-id`,
				message: "unhandled error",
			})
		);
	});

	test("request context (client capabilities) stays per request across yields", async () => {
		const { request } = setup();
		const answers = await Promise.all(
			Array.from({ length: 6 }, (_, index) =>
				Promise.resolve(
					request(
						null,
						"GET",
						"/api/_effect/capabilities",
						undefined,
						index % 2 === 0 ? { [CLIENT_CAPABILITIES_HEADER]: "plans-v5" } : {}
					)
				).then((response) => response.json() as Promise<unknown>)
			)
		);
		answers.forEach((answer, index) => {
			expect(answer).toEqual({
				capabilities: index % 2 === 0 ? ["plans-v5"] : [],
			});
		});
	});

	test("user routes get the user requireUser set, and its actor context", async () => {
		const { request } = setup();
		expect(
			await render(await request(null, "GET", "/api/_effect/whoami"))
		).toEqual({
			body: '{"error":{"code":"unauthorized","message":"Sign in required"}}',
			retryAfter: null,
			status: 401,
		});
		const response = await request(owner, "GET", "/api/_effect/whoami");
		expect(await response.json()).toEqual({ actor: "user", id: owner.id });
	});

	test("server routes run serverFor first and provide the server", async () => {
		const { request } = setup();
		const echo = (user: TestUser, id: string, body: unknown) =>
			request(user, "POST", `/api/_effect/servers/${id}/echo`, body, ORIGIN);
		expect(await (await echo(owner, SERVER_ID, { word: "hi" })).json()).toEqual(
			{ role: "owner", serverId: SERVER_ID, word: "hi" }
		);
		expect(await render(await echo(owner, "nope", {}))).toEqual({
			body: '{"error":{"code":"not_found","message":"Server not found"}}',
			retryAfter: null,
			status: 404,
		});
		membership = { permissions: ["console.read"], userId: member.id };
		expect(await render(await echo(member, SERVER_ID, {}))).toEqual({
			body: '{"error":{"code":"forbidden","message":"You don\'t have the Backups permission"}}',
			retryAfter: null,
			status: 403,
		});
		membership = { permissions: ["backups"], userId: member.id };
		const invalid = await render(await echo(member, SERVER_ID, { word: 1 }));
		expect(invalid.status).toBe(400);
		expect(invalid.body).toContain('"message":"Invalid request body"');
	});
});

describe("app runtime", () => {
	test("one runtime per deps, rebuilt after dispose", async () => {
		const { deps } = createTestApp();
		const first = createAppRuntime(deps);
		expect(appRuntimeFor(deps)).toBe(first);
		expect(await first.runPromise(ServerConfig.useSync((c) => c.port))).toBe(0);
		await disposeAppRuntime(deps);
		const second = appRuntimeFor(deps);
		expect(second).not.toBe(first);
		await disposeAppRuntime(deps);
	});
});
