import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	agentStatus,
	routeKey,
	sdkMethodName,
	TOOL_NAMES,
} from "@alchemy/shared/agent-routes";
import { API_ROUTES, type ApiRoute } from "@alchemy/shared/openapi";
import { PUBLISHED_API_ROUTES } from "@alchemy/shared/openapi-published";
import { generateRoutesSource, planMethods } from "../scripts/generate-routes";
import { Alchemy, ROUTE_METHODS } from "../src/index";

const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";
const SERVER_ID = "64f0c0ffee0123456789abcd";
const CRLF = /\r\n/g;

function fakeRoute(overrides: Partial<ApiRoute>): ApiRoute {
	return {
		auth: "user",
		method: "GET",
		path: "/api/widgets",
		since: "v7",
		summary: "List the widgets",
		tag: "Widgets",
		...overrides,
	};
}

interface Call {
	body: string | null;
	method: string;
	url: string;
}

/** A client whose fetch records each request and answers `{ ok: true }`. */
function recordingClient() {
	const calls: Call[] = [];
	const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({
			body: typeof init?.body === "string" ? init.body : null,
			method: init?.method ?? "GET",
			url: String(input),
		});
		return Promise.resolve(Response.json({ ok: true }));
	}) as typeof globalThis.fetch;
	const client = new Alchemy({
		apiKey: KEY,
		baseUrl: "https://api.test",
		fetch,
	});
	return { calls, client };
}

describe("generated route methods", () => {
	test("the committed file is up to date with API_ROUTES", () => {
		const committed = readFileSync(
			new URL("../src/generated/routes.ts", import.meta.url),
			"utf8"
		).replace(CRLF, "\n");
		expect(committed).toBe(generateRoutesSource());
	});

	test("every route an API key may call has a method, named like its MCP tool", () => {
		const routes = Object.getOwnPropertyNames(
			Object.getPrototypeOf(recordingClient().client.routes)
		);
		for (const route of API_ROUTES) {
			const key = routeKey(route);
			const published = PUBLISHED_API_ROUTES.includes(route);
			if (!published || agentStatus(route).kind !== "generated") {
				expect(ROUTE_METHODS[key]).toBeUndefined();
				continue;
			}
			// A pinned name: a new route needs a reviewed entry in TOOL_NAMES.
			expect(TOOL_NAMES[key]).toBeDefined();
			expect(ROUTE_METHODS[key]).toBe(sdkMethodName(route));
			expect(routes).toContain(sdkMethodName(route));
		}
	});

	test("denied, session and operator routes get no method", () => {
		const methods = new Set(Object.keys(ROUTE_METHODS));
		const denied = API_ROUTES.filter((route) => route.agent?.deny);
		const session = API_ROUTES.filter(
			(route) => route.auth === "session" || route.auth === "operator"
		);
		expect(denied.length).toBeGreaterThan(0);
		expect(session.length).toBeGreaterThan(0);
		for (const route of [...denied, ...session]) {
			expect(methods.has(routeKey(route))).toBe(false);
		}
	});

	test("a method sends its own method, path, body and query", async () => {
		const { calls, client } = recordingClient();
		await client.routes.installModpack({
			body: { packId: "fabulously-optimized", source: "modrinth" },
			params: { id: SERVER_ID },
		});
		await client.routes.listMinecraftVersions({ query: { type: "PAPER" } });
		await client.routes.deleteServer({ params: { id: SERVER_ID } });
		expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
			`POST https://api.test/api/servers/${SERVER_ID}/modpacks/install`,
			"GET https://api.test/api/catalog/minecraft/versions?type=PAPER",
			`DELETE https://api.test/api/servers/${SERVER_ID}`,
		]);
		expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
			packId: "fabulously-optimized",
			source: "modrinth",
		});
	});

	test("a path value cannot climb out of its place in the URL", async () => {
		const { calls, client } = recordingClient();
		await client.routes.getServer({ params: { id: "../account" } });
		expect(calls[0]?.url).toBe("https://api.test/api/servers/..%2Faccount");
	});
});

describe("the route method generator", () => {
	test("the doc comment says what spends money, what cannot be undone and what is secret", () => {
		const source = generateRoutesSource([
			fakeRoute({
				agent: { purchase: true },
				method: "POST",
				path: "/api/widgets",
				summary: "Buy a widget",
			}),
			fakeRoute({
				method: "DELETE",
				path: "/api/widgets/{id}",
				summary: "Delete a widget */ evil()",
			}),
			fakeRoute({
				agent: { secretFields: ["token"] },
				method: "POST",
				path: "/api/widgets/{id}/token",
				summary: "Make a widget token",
			}),
		]);
		expect(source).toContain("Spends money");
		expect(source).toContain("Cannot be undone.");
		expect(source).toContain("a secret shown only once: token");
		// Text from the route table can never end the comment early.
		expect(source).not.toContain("*/ evil()");
		expect(source).toContain("buyWidget(");
	});

	test("a route without a pinned name is named from its summary", () => {
		const [method] = planMethods([fakeRoute({ summary: "List the widgets" })]);
		expect(method?.name).toBe("listWidgets");
	});

	test("a route that does not answer JSON must be denied with a reason", () => {
		expect(() => planMethods([fakeRoute({ responseKind: "file" })])).toThrow(
			"agent.deny"
		);
		expect(
			planMethods([
				fakeRoute({ agent: { deny: "Raw bytes." }, responseKind: "file" }),
			])
		).toEqual([]);
	});

	test("two routes with the same name, or a name the client uses, are refused", () => {
		expect(() =>
			planMethods([
				fakeRoute({ path: "/api/widgets" }),
				fakeRoute({ path: "/api/widgets/all" }),
			])
		).toThrow("taken");
		expect(() => planMethods([fakeRoute({ summary: "Request" })])).toThrow(
			"taken"
		);
	});
});

describe("fields agents are never offered", () => {
	test("the generated methods leave them out of the body type", () => {
		const body = {
			gameId: "minecraft-java",
			location: "fsn1",
			name: "Agent made",
			planId: "spark",
		} as const;
		type CreateBody = NonNullable<
			Parameters<Alchemy["routes"]["createServer"]>[0]
		>["body"];
		const allowed: CreateBody = body;
		// @ts-expect-error the Static IP add-on is bought through the purchase tools
		const withStaticIp: CreateBody = { ...body, staticIp: true };
		// @ts-expect-error trial paths are never offered to agents
		const withTrial: CreateBody = { ...body, trial: true };
		expect([allowed, withStaticIp, withTrial]).toHaveLength(3);
	});
});
