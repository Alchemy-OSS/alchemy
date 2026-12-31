import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import {
	computeWebhookSignature,
	formatSignatureHeader,
	DELIVERY_HEADER as SERVER_DELIVERY_HEADER,
	EVENT_HEADER as SERVER_EVENT_HEADER,
	SIGNATURE_HEADER as SERVER_SIGNATURE_HEADER,
	SIGNATURE_TOLERANCE_SECONDS as SERVER_TOLERANCE,
} from "@alchemy/shared/notifications";
import { PUBLISHED_API_ROUTES } from "@alchemy/shared/openapi-published";
import { buildNamedDocument, generateApiTypes } from "../scripts/generate";
import {
	DELIVERY_HEADER,
	EVENT_HEADER,
	SIGNATURE_HEADER,
	SIGNATURE_TOLERANCE_SECONDS,
	verifyWebhook,
} from "../src/index";

const read = (path: string) =>
	readFileSync(new URL(path, import.meta.url), "utf8");

/**
 * Routes without a named method on the client. They stay reachable through
 * the typed `client.request(method, path)`. A new route of the API must be
 * given a method or be listed here, so the SDK never falls behind silently.
 */
const REQUEST_ONLY = new Set([
	// Not JSON: the socket has `servers.connect`, the rest are streams.
	"GET /api/servers/{id}/ws",
	"POST /api/servers/{id}/ai",
	"GET /api/public/servers/{label}/badge.svg",
	// Modpacks and the waitlist.
	"GET /api/servers/{id}/modpacks/search",
	"GET /api/servers/{id}/modpacks/{source}/{packId}/versions",
	"POST /api/servers/{id}/modpacks/preflight",
	"POST /api/servers/{id}/modpacks/install",
	"POST /api/waitlist",
	"GET /api/legal",
	"GET /api/account/trial",
	// Steam game updates: covered by the generated `client.routes` methods.
	"GET /api/servers/{id}/steam-updates",
	"PATCH /api/servers/{id}/steam-updates",
	"POST /api/servers/{id}/steam-updates/update",
	// Wake links: covered by the generated `client.routes` methods; the
	// public pair is for players who hold the link.
	"GET /api/servers/{id}/wake-link",
	"POST /api/servers/{id}/wake-link",
	"DELETE /api/servers/{id}/wake-link",
	"GET /api/public/wake/{token}",
	"POST /api/public/wake/{token}",
	// Long jobs of a server: covered by the generated `client.routes` methods.
	"GET /api/servers/{id}/tasks",
	// Plan add-ons: covered by the generated `client.routes` methods.
	"GET /api/servers/{id}/plan-addons",
	"POST /api/servers/{id}/plan-addons/quote",
	// Servers sold by a platform: covered by the generated `client.routes`.
	"POST /api/partner/servers",
	"POST /api/partner/servers/{id}/cancel",
	"POST /api/partner/servers/{id}/resume",
	"GET /health/live",
	"GET /health/ready",
]);

const CALL = /\.(?:request|send)\(\s*"(\w+)",\s*"([^"]+)"/g;

describe("contract", () => {
	test("the generated types are up to date with @alchemy/shared", async () => {
		const expected = await generateApiTypes();
		const committed = read("../src/generated/api.ts").replace(/\r\n/g, "\n");
		// Run `bun run generate` in packages/sdk when this fails.
		expect(committed === expected).toBe(true);
	}, 120_000);

	test("every route an API key can call has a client method", () => {
		const resources = readdirSync(new URL("../src/resources/", import.meta.url))
			.filter((file) => file.endsWith(".ts"))
			.sort();
		// The methods live in these modules; finding none would check nothing.
		expect(resources).toContain("servers.ts");
		const source = [
			...resources.map((file) => `../src/resources/${file}`),
			"../src/live.ts",
			"../src/uploads.ts",
		]
			.map(read)
			.join("\n");
		const called = new Set(
			[...source.matchAll(CALL)].map(
				([, method, path]) => `${method?.toUpperCase()} ${path}`
			)
		);
		// Routes of unreleased features are not in the client.
		const known = new Set(
			PUBLISHED_API_ROUTES.map((r) => `${r.method} ${r.path}`)
		);
		// Every call in the client is a real, published route.
		expect([...called].filter((route) => !known.has(route))).toEqual([]);
		// Session and operator routes refuse API keys by design.
		const reachable = PUBLISHED_API_ROUTES.filter(
			(r) => r.auth === "user" || r.auth === "public"
		).map((r) => `${r.method} ${r.path}`);
		const missing = reachable.filter(
			(route) => !(called.has(route) || REQUEST_ONLY.has(route))
		);
		expect(missing).toEqual([]);
		// The list above holds no stale entries.
		expect(
			[...REQUEST_ONLY].filter(
				(route) => !known.has(route) || called.has(route)
			)
		).toEqual([]);
	});
});

test("the types know the header and every success status of a create (#278)", async () => {
	const { paths } = (await buildNamedDocument()) as {
		paths: Record<
			string,
			Record<
				string,
				{ parameters: { in: string }[]; responses: Record<string, object> }
			>
		>;
	};
	const create = paths["/api/servers"]?.post;
	expect(create?.parameters).toMatchObject([
		{ in: "header", name: "Idempotency-Key", required: false },
	]);
	const named = {
		content: {
			"application/json": {
				schema: { $ref: "#/components/schemas/CreateServerResponse" },
			},
		},
	};
	expect(create?.responses["200"]).toMatchObject(named);
	expect(create?.responses["201"]).toMatchObject(named);
});

/**
 * The webhook code of the SDK against the platform's own signing code. The
 * other webhook tests sign by themselves, so they also run in the standalone
 * copy of this package, which has no `@alchemy/shared`.
 */
describe("webhook contract", () => {
	test("uses the same header names and tolerance as the platform", () => {
		expect(SIGNATURE_HEADER).toBe(SERVER_SIGNATURE_HEADER);
		expect(EVENT_HEADER).toBe(SERVER_EVENT_HEADER);
		expect(DELIVERY_HEADER).toBe(SERVER_DELIVERY_HEADER);
		expect(SIGNATURE_TOLERANCE_SECONDS).toBe(SERVER_TOLERANCE);
	});

	test("accepts a delivery signed by the platform's own code", async () => {
		const secret = "whsec_test_secret";
		const now = 1_800_000_000;
		const body = JSON.stringify({ event: "server.crashed", id: "d1" });
		const header = formatSignatureHeader(
			now,
			await computeWebhookSignature(secret, now, body)
		);
		const event = await verifyWebhook({
			body,
			header,
			nowSeconds: now + 10,
			secret,
		});
		expect(event.id).toBe("d1");
	});
});
