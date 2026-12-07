/**
 * Agent coverage: every API route an API key may call is an MCP tool and an
 * SDK method, or is on the agent deny list with a reason.
 *
 *   bun scripts/check-agent-coverage.ts     prints the table; exit 1 on a gap
 *
 * Sources: `PUBLISHED_API_ROUTES` (packages/shared/src/openapi-published.ts:
 * `API_ROUTES` without the routes of unreleased features, which are not
 * mounted and get no tool or method) with its optional `agent` field, the generated MCP tools (packages/mcp/src/generated/tools.ts),
 * the routes hand-written MCP tools cover (packages/mcp/src/hand-written.ts)
 * and the generated SDK methods (packages/sdk/src/generated/routes.ts).
 *
 * A gap is: a key-callable route with no MCP tool or no SDK method, a deny
 * entry without a reason, a hand-written entry for a route or tool that does
 * not exist, or a generated tool or method for a route that is gone or
 * denied (the generated files are out of date: run `bun run generate` in
 * packages/mcp and packages/sdk).
 */
import { ACTION_TOOLS } from "../packages/mcp/src/action-tools";
import { ROUTE_TOOL_SPECS } from "../packages/mcp/src/generated/tools";
import { HAND_WRITTEN_ROUTES } from "../packages/mcp/src/hand-written";
import { READ_TOOLS } from "../packages/mcp/src/read-tools";
import { ROUTE_METHODS } from "../packages/sdk/src/generated/routes";
import { agentStatus, routeKey } from "../packages/shared/src/agent-routes";
import type { ApiRoute } from "../packages/shared/src/openapi";
import { PUBLISHED_API_ROUTES } from "../packages/shared/src/openapi-published";

export type CoverageKind = "covered" | "denied" | "hand-written";

export interface CoverageRow {
	kind: CoverageKind;
	/** The reason, for a denied route. */
	reason?: string;
	route: string;
	/** The SDK method, when there is one. */
	sdk?: string;
	/** The MCP tools of the route (one, or the hand-written ones). */
	tools: readonly string[];
}

export interface CoverageReport {
	problems: string[];
	rows: CoverageRow[];
	/** Session and operator routes: an API key cannot call them. */
	sessionOnly: number;
}

export interface CoverageInput {
	/** Route -> the hand-written tools that cover it. */
	handWrittenRoutes: Readonly<Record<string, readonly string[]>>;
	/** Hand-written tool names that exist in the MCP toolbox. */
	handWrittenToolNames: readonly string[];
	routes: readonly ApiRoute[];
	/** Route -> its generated SDK method. */
	sdkMethods: Readonly<Record<string, string>>;
	/** Route -> its generated MCP tool. */
	toolsByRoute: ReadonlyMap<string, string>;
}

function deniedRow(key: string, reason: string, problems: string[]) {
	if (reason === "") {
		problems.push(`${key}: agent.deny needs a reason an agent can read`);
	}
	return { kind: "denied", reason, route: key, tools: [] } as const;
}

function toolsOf(
	key: string,
	input: CoverageInput,
	problems: string[]
): Pick<CoverageRow, "kind" | "tools"> {
	const handWritten = input.handWrittenRoutes[key];
	const generated = input.toolsByRoute.get(key);
	if (handWritten && generated) {
		problems.push(
			`${key}: has a generated tool (${generated}) and hand-written tools; the generator should skip it`
		);
	}
	if (handWritten) {
		return { kind: "hand-written", tools: handWritten };
	}
	if (!generated) {
		problems.push(
			`${key}: no MCP tool. Run "bun run generate" in packages/mcp, or give the route agent.deny with a reason`
		);
	}
	return { kind: "covered", tools: generated ? [generated] : [] };
}

/** Problems with entries that point at routes or tools that do not exist. */
function staleEntries(
	input: CoverageInput,
	callable: ReadonlySet<string>
): string[] {
	const problems: string[] = [];
	const known = new Set(input.handWrittenToolNames);
	for (const [key, tools] of Object.entries(input.handWrittenRoutes)) {
		if (!callable.has(key)) {
			problems.push(
				`${key}: listed in packages/mcp/src/hand-written.ts, but no such route is open to agents`
			);
		}
		for (const tool of tools) {
			if (!known.has(tool)) {
				problems.push(`${key}: the hand-written tool "${tool}" does not exist`);
			}
		}
	}
	for (const [key, tool] of input.toolsByRoute) {
		if (!callable.has(key)) {
			problems.push(
				`${key}: generated MCP tool "${tool}" for a route that is gone or denied. Run "bun run generate" in packages/mcp`
			);
		}
	}
	for (const [key, method] of Object.entries(input.sdkMethods)) {
		if (!callable.has(key)) {
			problems.push(
				`${key}: generated SDK method "${method}" for a route that is gone or denied. Run "bun run generate" in packages/sdk`
			);
		}
	}
	return problems;
}

/** The coverage of every route, and every gap. */
export function checkAgentCoverage(input: CoverageInput): CoverageReport {
	const problems: string[] = [];
	const rows: CoverageRow[] = [];
	const callable = new Set<string>();
	let sessionOnly = 0;
	for (const route of input.routes) {
		const key = routeKey(route);
		const status = agentStatus(route);
		if (status.kind === "not_key_callable") {
			sessionOnly += 1;
			continue;
		}
		if (status.kind === "denied") {
			rows.push(deniedRow(key, status.reason, problems));
			continue;
		}
		callable.add(key);
		const sdk = input.sdkMethods[key];
		if (!sdk) {
			problems.push(
				`${key}: no SDK method. Run "bun run generate" in packages/sdk`
			);
		}
		rows.push({ ...toolsOf(key, input, problems), route: key, sdk });
	}
	problems.push(...staleEntries(input, callable));
	return { problems, rows, sessionOnly };
}

const KIND_ORDER: readonly CoverageKind[] = [
	"covered",
	"hand-written",
	"denied",
];

/** The table, one line per route, grouped by kind, then the gaps. */
export function formatCoverageReport(report: CoverageReport): string {
	const width = Math.max(...report.rows.map((row) => row.route.length), 0);
	const lines: string[] = [];
	for (const kind of KIND_ORDER) {
		const rows = report.rows.filter((row) => row.kind === kind);
		lines.push(`${kind} (${rows.length})`);
		for (const row of rows) {
			const detail =
				kind === "denied"
					? `denied: ${row.reason}`
					: `${row.tools.join(", ") || "-"}  sdk ${row.sdk ?? "-"}`;
			lines.push(`  ${row.route.padEnd(width)}  ${detail}`);
		}
	}
	lines.push(
		`not offered to agents: ${report.sessionOnly} session and operator routes (an API key cannot call them)`
	);
	if (report.problems.length > 0) {
		lines.push(
			"",
			`Gaps (${report.problems.length}):`,
			...report.problems.map((problem) => `  ${problem}`)
		);
	} else {
		lines.push(
			"",
			"agent coverage: every route an API key may call is an MCP tool and an SDK method, or denied with a reason"
		);
	}
	return lines.join("\n");
}

/** The coverage of this repository's routes, tools and SDK methods. */
export function runAgentCoverageCheck(): CoverageReport {
	return checkAgentCoverage({
		handWrittenRoutes: HAND_WRITTEN_ROUTES,
		handWrittenToolNames: [...READ_TOOLS, ...ACTION_TOOLS].map(
			(tool) => tool.name
		),
		routes: PUBLISHED_API_ROUTES,
		sdkMethods: ROUTE_METHODS,
		toolsByRoute: new Map(
			ROUTE_TOOL_SPECS.map((spec) => [
				routeKey({ method: spec.method, path: spec.path }),
				spec.name,
			])
		),
	});
}

if (import.meta.main) {
	const report = runAgentCoverageCheck();
	const failed = report.problems.length > 0;
	(failed ? console.error : console.log)(formatCoverageReport(report));
	process.exit(failed ? 1 : 0);
}
