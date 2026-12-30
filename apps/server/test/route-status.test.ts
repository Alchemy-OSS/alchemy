import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import {
	API_ROUTES,
	type ApiRoute,
	buildOpenApiDocument,
} from "@alchemy/shared/openapi";
import { SERVER_PATH } from "@alchemy/shared/openapi-route";

/**
 * #245: the API document names the status a route answers with. Every handler
 * that answers `201` has `successStatus: 201` in the registry, and no other.
 * #278: the same for `202` and for the `Idempotency-Key` header, and the
 * document takes the parameters the routes take.
 */

const ROUTES_DIR = new URL("../src/routes/", import.meta.url);
const HANDLER = /\bapp\.(get|post|put|patch|delete)\(\s*[`"]([^`"]+)[`"]/g;
const CREATED = /\b201\b/;
const ACCEPTED = /\b202\b/;
const READS_KEY = /\breadCreateIntent\(/;
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
/** `/:id/x`, `/{id}/x` and a path constant of the member routes. */
const PARAM = /:\w+|\{\w+\}/g;
const TRANSFER_CONSTANT = /\$\{TRANSFER_SEGMENT\}/;

/** Where a route file is mounted (`createApp`), for paths without `/api`. */
function mountOf(file: string): string {
	if (file === "partner.ts") {
		return "/api/partner";
	}
	return file.startsWith("admin") ? "/api/admin" : "/api/servers";
}

function normalPath(path: string): string {
	return path.replace(TRANSFER_CONSTANT, "transfer").replace(PARAM, "{}");
}

/** `METHOD path` of every handler whose code matches. */
function handlersWith(pattern: RegExp): string[] {
	const found: string[] = [];
	for (const file of readdirSync(ROUTES_DIR)) {
		if (!file.endsWith(".ts")) {
			continue;
		}
		const source = readFileSync(new URL(file, ROUTES_DIR), "utf8").replace(
			COMMENT,
			""
		);
		const handlers = [...source.matchAll(HANDLER)];
		for (const [index, match] of handlers.entries()) {
			const code = source.slice(match.index, handlers[index + 1]?.index);
			const [, method = "", path = ""] = match;
			// Internal routes are not in the API document.
			if (!pattern.test(code) || path.startsWith("/internal")) {
				continue;
			}
			const full = path.startsWith("/api")
				? path
				: mountOf(file) + (path === "/" ? "" : path);
			found.push(`${method.toUpperCase()} ${normalPath(full)}`);
		}
	}
	return found.sort();
}

function documentedWhere(wanted: (route: ApiRoute) => boolean): string[] {
	return API_ROUTES.filter(wanted)
		.map((route) => `${route.method} ${normalPath(route.path)}`)
		.sort();
}

interface Parameter {
	in: string;
	name: string;
	required: boolean;
	schema: Record<string, unknown>;
}

interface Operation {
	parameters: Parameter[];
	responses: Record<
		string,
		{ content?: Record<string, { schema: { properties?: object } }> }
	>;
}

function operation(method: string, path: string): Operation {
	const document = buildOpenApiDocument(API_ROUTES, {
		serverUrl: "https://api.example.com",
		version: "0.0.0",
	}) as { paths: Record<string, Record<string, Operation>> };
	const found = document.paths[path]?.[method];
	if (!found) {
		throw new Error(`The document has no ${method} ${path}`);
	}
	return found;
}

function parameter(method: string, path: string, name: string) {
	return operation(method, path).parameters.find(
		(entry) => entry.name === name
	);
}

test("the document says 201 for exactly the routes that answer it", () => {
	const documented = documentedWhere((route) => route.successStatus === 201);
	const created = handlersWith(CREATED);
	// The reader above works: these two are read from different files.
	expect(created).toContain("POST /api/servers");
	expect(created).toContain("POST /api/servers/{}/backups");
	expect(documented).toEqual(created);

	const statuses = (method: string, path: string) =>
		Object.keys(operation(method, path).responses);
	expect(statuses("get", "/api/servers")).toEqual(["200", "default"]);
	expect(statuses("post", `${SERVER_PATH}/backups`)).toEqual([
		"201",
		"default",
	]);
});

test("the document names the Idempotency-Key of exactly the routes that read it", () => {
	const reading = handlersWith(READS_KEY);
	expect(reading).toContain("POST /api/servers");
	expect(reading).toContain("POST /api/partner/servers");
	expect(
		// The Flex route is in another folder than the ones read here.
		documentedWhere((route) => route.idempotencyKey === true).filter(
			(route) => route !== "POST /api/flex/servers"
		)
	).toEqual(reading);

	const { responses } = operation("post", "/api/servers");
	// A repeat answers 200, with the body of the first answer.
	expect(Object.keys(responses)).toEqual(["200", "201", "default"]);
	expect(responses["200"]?.content).toEqual(responses["201"]?.content);
	expect(parameter("post", "/api/servers", "Idempotency-Key")).toMatchObject({
		in: "header",
		required: false,
		schema: { pattern: "^[\\w:.-]{8,128}$" },
	});
});

test("the document says 202 for exactly the routes that answer it", () => {
	const accepting = handlersWith(ACCEPTED);
	expect(accepting).toEqual(["POST /api/servers/{}/power"]);
	expect(documentedWhere((route) => route.acceptedMeans !== undefined)).toEqual(
		accepting
	);

	const { responses } = operation("post", `${SERVER_PATH}/power`);
	expect(Object.keys(responses)).toEqual(["200", "202", "default"]);
	const answer = responses["202"]?.content?.["application/json"]?.schema;
	expect(Object.keys(answer?.properties ?? {})).toEqual(["ok", "queued"]);
});

test("the document takes the parameters the routes take", () => {
	expect(parameter("get", `${SERVER_PATH}/activity`, "limit")).toMatchObject({
		required: false,
		schema: { default: 100, maximum: 500, minimum: 1 },
	});
	expect(parameter("get", `${SERVER_PATH}/worlds`, "sizes")).toMatchObject({
		required: false,
		schema: { enum: ["true", "false"] },
	});
	for (const [method, path, required] of [
		["get", "files", false],
		["post", "files/upload", false],
		["get", "files/content", true],
		["get", "files/download", true],
	] as const) {
		expect(parameter(method, `${SERVER_PATH}/${path}`, "path")?.required).toBe(
			required
		);
	}
});
