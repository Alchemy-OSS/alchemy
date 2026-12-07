import { describe, expect, test } from "bun:test";

import { isKeyCallable, routeKey } from "../packages/shared/src/agent-routes";
import { API_ROUTES, type ApiRoute } from "../packages/shared/src/openapi";
import { PUBLISHED_API_ROUTES } from "../packages/shared/src/openapi-published";
import { gateOpen } from "../packages/shared/src/release";
import {
	type CoverageInput,
	checkAgentCoverage,
	formatCoverageReport,
	runAgentCoverageCheck,
} from "./check-agent-coverage";

function route(overrides: Partial<ApiRoute>): ApiRoute {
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

const LIST = route({});
const BUY = route({
	agent: { purchase: true },
	method: "POST",
	path: "/api/widgets",
	summary: "Buy a widget",
});
const BADGE = route({
	agent: { deny: "An image, not data." },
	path: "/api/widgets/badge.svg",
});
const SESSION = route({ auth: "session", path: "/api/keys" });

/** A table where every route is covered; a test breaks one part of it. */
function input(overrides: Partial<CoverageInput> = {}): CoverageInput {
	return {
		handWrittenRoutes: { "GET /api/widgets": ["list_widgets"] },
		handWrittenToolNames: ["list_widgets"],
		routes: [LIST, BUY, BADGE, SESSION],
		sdkMethods: {
			"GET /api/widgets": "listWidgets",
			"POST /api/widgets": "buyWidget",
		},
		toolsByRoute: new Map([["POST /api/widgets", "buy_widget"]]),
		...overrides,
	};
}

describe("agent coverage", () => {
	test("this repository has no gaps", () => {
		const report = runAgentCoverageCheck();
		expect(report.problems).toEqual([]);
		const kinds = new Set(report.rows.map((row) => row.kind));
		expect([...kinds].sort()).toEqual(["covered", "denied", "hand-written"]);
		// Session and operator routes (API keys, sign-in, account deletion)
		// are never offered.
		const sessionOnly = PUBLISHED_API_ROUTES.filter(
			(item) => !isKeyCallable(item)
		);
		expect(report.sessionOnly).toBe(sessionOnly.length);
		const rows = new Set(report.rows.map((row) => row.route));
		for (const item of sessionOnly) {
			expect(rows.has(routeKey(item))).toBe(false);
		}
		// Routes of unreleased features (`release`) are not mounted, so they
		// are neither tools nor SDK methods, nor gaps.
		const hidden = API_ROUTES.filter((item) => !gateOpen(item.release));
		for (const item of hidden) {
			expect(rows.has(routeKey(item))).toBe(false);
		}
	});

	test("every denied route in this repository has a reason", () => {
		const denied = runAgentCoverageCheck().rows.filter(
			(row) => row.kind === "denied"
		);
		expect(denied.length).toBeGreaterThan(0);
		for (const row of denied) {
			expect(row.reason?.length ?? 0).toBeGreaterThan(10);
		}
	});

	test("a complete table sorts routes into covered, hand-written and denied", () => {
		const report = checkAgentCoverage(input());
		expect(report.problems).toEqual([]);
		expect(report.sessionOnly).toBe(1);
		expect(
			report.rows.map((row) => `${row.kind} ${row.route} ${row.tools}`)
		).toEqual([
			"hand-written GET /api/widgets list_widgets",
			"covered POST /api/widgets buy_widget",
			"denied GET /api/widgets/badge.svg ",
		]);
	});

	test("a route with no MCP tool or no SDK method is a gap", () => {
		const report = checkAgentCoverage(
			input({
				sdkMethods: { "GET /api/widgets": "listWidgets" },
				toolsByRoute: new Map(),
			})
		);
		expect(report.problems).toEqual([
			'POST /api/widgets: no SDK method. Run "bun run generate" in packages/sdk',
			'POST /api/widgets: no MCP tool. Run "bun run generate" in packages/mcp, or give the route agent.deny with a reason',
		]);
	});

	test("a deny entry without a reason is a gap", () => {
		const report = checkAgentCoverage(
			input({
				routes: [LIST, BUY, route({ agent: { deny: "  " }, path: "/api/x" })],
			})
		);
		expect(report.problems).toEqual([
			"GET /api/x: agent.deny needs a reason an agent can read",
		]);
	});

	test("hand-written entries for a missing route or tool are gaps", () => {
		const report = checkAgentCoverage(
			input({
				handWrittenRoutes: {
					"GET /api/gone": ["list_widgets"],
					"GET /api/widgets": ["list_widgetz"],
				},
			})
		);
		expect(report.problems).toEqual([
			"GET /api/gone: listed in packages/mcp/src/hand-written.ts, but no such route is open to agents",
			'GET /api/widgets: the hand-written tool "list_widgetz" does not exist',
		]);
	});

	test("a route with both a generated and a hand-written tool is a gap", () => {
		const report = checkAgentCoverage(
			input({
				toolsByRoute: new Map([
					["GET /api/widgets", "list_widgets_again"],
					["POST /api/widgets", "buy_widget"],
				]),
			})
		);
		expect(report.problems).toEqual([
			"GET /api/widgets: has a generated tool (list_widgets_again) and hand-written tools; the generator should skip it",
		]);
	});

	test("generated tools and methods for a denied or removed route are gaps", () => {
		const report = checkAgentCoverage(
			input({
				sdkMethods: {
					"GET /api/widgets": "listWidgets",
					"GET /api/widgets/badge.svg": "getBadge",
					"POST /api/widgets": "buyWidget",
				},
				toolsByRoute: new Map([
					["DELETE /api/widgets", "delete_widgets"],
					["POST /api/widgets", "buy_widget"],
				]),
			})
		);
		expect(report.problems).toEqual([
			'DELETE /api/widgets: generated MCP tool "delete_widgets" for a route that is gone or denied. Run "bun run generate" in packages/mcp',
			'GET /api/widgets/badge.svg: generated SDK method "getBadge" for a route that is gone or denied. Run "bun run generate" in packages/sdk',
		]);
	});

	test("the printed table groups the routes and lists the gaps", () => {
		const clean = formatCoverageReport(checkAgentCoverage(input()));
		expect(clean.split("\n")).toEqual([
			"covered (1)",
			"  POST /api/widgets           buy_widget  sdk buyWidget",
			"hand-written (1)",
			"  GET /api/widgets            list_widgets  sdk listWidgets",
			"denied (1)",
			"  GET /api/widgets/badge.svg  denied: An image, not data.",
			"not offered to agents: 1 session and operator routes (an API key cannot call them)",
			"",
			"agent coverage: every route an API key may call is an MCP tool and an SDK method, or denied with a reason",
		]);
		const broken = formatCoverageReport(
			checkAgentCoverage(input({ toolsByRoute: new Map() }))
		);
		expect(broken).toContain("Gaps (1):");
		expect(broken).toContain("  POST /api/widgets: no MCP tool.");
	});
});
