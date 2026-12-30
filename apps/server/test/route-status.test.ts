import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { API_ROUTES, buildOpenApiDocument } from "@alchemy/shared/openapi";

/**
 * #245: the API document names the status a route answers with. Every handler
 * that answers `201` has `successStatus: 201` in the registry, and no other.
 */

const ROUTES_DIR = new URL("../src/routes/", import.meta.url);
const HANDLER = /\bapp\.(get|post|put|patch|delete)\(\s*[`"]([^`"]+)[`"]/g;
const CREATED = /\b201\b/;
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
/** `/:id/x`, `/{id}/x` and a path constant of the member routes. */
const PARAM = /:\w+|\{\w+\}/g;
const TRANSFER_CONSTANT = "$" + "{TRANSFER_SEGMENT}";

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

/** `METHOD path` of every handler whose code answers 201. */
function createdBySource(): string[] {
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
			if (!CREATED.test(code) || path.startsWith("/internal")) {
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

test("the document says 201 for exactly the routes that answer it", () => {
	const documented = API_ROUTES.filter((route) => route.successStatus === 201)
		.map((route) => `${route.method} ${normalPath(route.path)}`)
		.sort();
	const created = createdBySource();
	// The reader above works: these two are read from different files.
	expect(created).toContain("POST /api/servers");
	expect(created).toContain("POST /api/servers/{}/backups");
	expect(documented).toEqual(created);

	const document = buildOpenApiDocument(API_ROUTES, {
		serverUrl: "https://api.example.com",
		version: "0.0.0",
	}) as {
		paths: Record<string, Record<string, { responses: object }>>;
	};
	const { get, post } = document.paths["/api/servers"] ?? {};
	expect(Object.keys(get?.responses ?? {})).toEqual(["200", "default"]);
	expect(Object.keys(post?.responses ?? {})).toEqual(["201", "default"]);
});
