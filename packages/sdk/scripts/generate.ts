/**
 * Generates `src/generated/api.ts`: the TypeScript types of the public API,
 * derived from the zod contract in `@alchemy/shared`. The published SDK
 * carries only these types, so it has no runtime dependency on zod or on
 * the workspace.
 *
 * The server's OpenAPI document (`buildOpenApiDocument`) inlines every
 * schema. Here each exported `*Schema` of `@alchemy/shared` is registered
 * under its name first, so the document refers to `GameServerDto`, `Stats`
 * and so on by name and the generated types stay readable.
 *
 * Run with `bun run generate`. `test/generated.test.ts` fails when the
 * committed file is out of date.
 */
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ApiRoute, buildOpenApiDocument } from "@alchemy/shared/openapi";
import { jsonSuccesses } from "@alchemy/shared/openapi-operation";
import { PUBLISHED_API_ROUTES } from "@alchemy/shared/openapi-published";
import openapiTS, { astToString } from "openapi-typescript";
import { z } from "zod";
import { ROUTES_OUTPUT, writeRoutes } from "./generate-routes";

type Json = Record<string, unknown>;
type Direction = "input" | "output";

const SHARED_SRC = fileURLToPath(new URL("../../shared/src/", import.meta.url));
const OUTPUT = fileURLToPath(
	new URL("../src/generated/api.ts", import.meta.url)
);
const DEFS_PREFIX = "#/$defs/";
const COMPONENTS_PREFIX = "#/components/schemas/";
const SCHEMA_SUFFIX = "Schema";
/** Suffix of a named schema whose request shape differs from its response shape. */
const INPUT_SUFFIX = "Input";

/** Types that are not a route body or response but that SDK users handle. */
const EXTRA_SCHEMAS: readonly { direction: Direction; name: string }[] = [
	{ direction: "output", name: "ServerSocketMessage" },
	{ direction: "input", name: "ClientSocketMessage" },
	{ direction: "output", name: "NotificationPayload" },
];

async function loadNamedSchemas(): Promise<Map<string, z.ZodType>> {
	const named = new Map<string, z.ZodType>();
	const seen = new Set<z.ZodType>();
	const files = readdirSync(SHARED_SRC)
		.filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
		.sort();
	for (const file of files) {
		const module = (await import(join(SHARED_SRC, file))) as Record<
			string,
			unknown
		>;
		for (const exportName of Object.keys(module).sort()) {
			const value = module[exportName];
			if (!(exportName.endsWith(SCHEMA_SUFFIX) && value instanceof z.ZodType)) {
				continue;
			}
			const name = exportName.slice(0, -SCHEMA_SUFFIX.length);
			if (seen.has(value) || named.has(name)) {
				continue;
			}
			seen.add(value);
			named.set(name, value);
		}
	}
	return named;
}

/** Deep copy with every `$ref` rewritten by `rename`. */
function mapRefs(value: unknown, rename: (name: string) => string): unknown {
	if (Array.isArray(value)) {
		return value.map((item) => mapRefs(item, rename));
	}
	if (value === null || typeof value !== "object") {
		return value;
	}
	const out: Json = {};
	for (const [key, child] of Object.entries(value)) {
		out[key] =
			key === "$ref" && typeof child === "string"
				? COMPONENTS_PREFIX + rename(child.slice(DEFS_PREFIX.length))
				: mapRefs(child, rename);
	}
	return out;
}

function refNames(value: unknown, found = new Set<string>()): Set<string> {
	if (Array.isArray(value)) {
		for (const item of value) {
			refNames(item, found);
		}
	} else if (value !== null && typeof value === "object") {
		for (const [key, child] of Object.entries(value)) {
			if (key === "$ref" && typeof child === "string") {
				found.add(child.slice(DEFS_PREFIX.length));
			} else {
				refNames(child, found);
			}
		}
	}
	return found;
}

/**
 * Text used to compare the request and response shape of one schema.
 * `additionalProperties: false` only appears on the response side and does
 * not change the generated type.
 */
function comparable(value: unknown): string {
	return JSON.stringify(value, (key, child) =>
		key === "additionalProperties" && child === false ? undefined : child
	);
}

class Converter {
	readonly defs: Record<Direction, Map<string, Json>> = {
		input: new Map(),
		output: new Map(),
	};
	readonly #registry = z.registry<{ enum?: unknown[]; id: string }>();

	constructor(named: Map<string, z.ZodType>) {
		for (const [id, schema] of named) {
			// A published enum narrower than the schema (the game ids: only the
			// games of the passed list) is kept, as in the OpenAPI document.
			const published = z.globalRegistry.get(schema)?.enum;
			this.#registry.add(
				schema,
				Array.isArray(published) ? { enum: published, id } : { id }
			);
		}
	}

	/** JSON Schema of `schema` with `#/$defs/` refs; its defs are collected. */
	convert(schema: z.ZodType, direction: Direction): Json {
		const {
			$defs,
			$schema: _ignored,
			...rest
		} = z.toJSONSchema(schema, {
			io: direction,
			metadata: this.#registry,
			unrepresentable: "any",
		}) as Json;
		for (const [name, def] of Object.entries(($defs ?? {}) as Json)) {
			const known = this.defs[direction].get(name);
			if (known && comparable(known) !== comparable(def)) {
				throw new Error(`Schema "${name}" converts to two ${direction} shapes`);
			}
			this.defs[direction].set(name, def as Json);
		}
		return rest;
	}

	/** Follow a root `$ref` (a registered schema converts to one). */
	resolve(schema: Json, direction: Direction): Json {
		const ref = schema.$ref;
		if (typeof ref !== "string") {
			return schema;
		}
		const target = this.defs[direction].get(ref.slice(DEFS_PREFIX.length));
		if (!target) {
			throw new Error(`Unknown schema reference ${ref}`);
		}
		return this.resolve(target, direction);
	}

	/**
	 * Names whose request shape differs from the response shape (a default,
	 * an optional field), and every name that refers to one of them.
	 */
	splitNames(): Set<string> {
		const split = new Set<string>();
		const both = [...this.defs.input.keys()].filter((name) =>
			this.defs.output.has(name)
		);
		for (const name of both) {
			if (
				comparable(this.defs.input.get(name)) !==
				comparable(this.defs.output.get(name))
			) {
				split.add(name);
			}
		}
		let grew = true;
		while (grew) {
			grew = false;
			for (const name of both) {
				if (split.has(name)) {
					continue;
				}
				const refs = refNames(this.defs.input.get(name));
				if ([...refs].some((ref) => split.has(ref))) {
					split.add(name);
					grew = true;
				}
			}
		}
		return split;
	}
}

interface RouteSchemas {
	body?: Json;
	query?: Json[];
	response?: Json;
}

function queryParameters(converter: Converter, schema: z.ZodType): Json[] {
	const converted = converter.resolve(
		converter.convert(schema, "input"),
		"input"
	);
	const properties = (converted.properties ?? {}) as Record<string, Json>;
	const required = new Set((converted.required as string[] | undefined) ?? []);
	return Object.entries(properties).map(([name, property]) => ({
		in: "query",
		name,
		required: required.has(name),
		schema: property,
	}));
}

/** Path and header parameters: their schemas have no names to refer to. */
function plainParameters(operation: Json): Json[] {
	return ((operation.parameters ?? []) as Json[]).filter(
		(parameter) => parameter.in !== "query"
	);
}

function jsonContent(schema: unknown, extra: Json): Json {
	return { ...extra, content: { "application/json": { schema } } };
}

const sameName = (name: string) => name;

/** Every named schema, with the request shape of a split name under its own name. */
function componentSchemas(
	converter: Converter,
	split: Set<string>,
	inputName: (name: string) => string
): Record<string, unknown> {
	const schemas: Record<string, unknown> = {};
	for (const [name, def] of converter.defs.output) {
		schemas[name] = mapRefs(def, sameName);
	}
	for (const [name, def] of converter.defs.input) {
		const target = inputName(name);
		if (split.has(name) && converter.defs.input.has(target)) {
			throw new Error(`Schema name ${target} is already taken`);
		}
		if (split.has(name) || !converter.defs.output.has(name)) {
			schemas[target] = mapRefs(def, inputName);
		}
	}
	return schemas;
}

/** Replace an operation's inlined schemas by the ones that use names. */
function applySchemas(
	operation: Json,
	spec: ApiRoute,
	found: RouteSchemas,
	inputName: (name: string) => string
): void {
	operation.parameters = [
		...plainParameters(operation),
		...(mapRefs(found.query ?? [], inputName) as Json[]),
	];
	if (found.body) {
		operation.requestBody = jsonContent(mapRefs(found.body, inputName), {
			required: true,
		});
	}
	if (found.response) {
		for (const { description, status } of jsonSuccesses(spec)) {
			(operation.responses as Json)[status] = jsonContent(
				mapRefs(found.response, sameName),
				{ description }
			);
		}
	}
}

/** The OpenAPI document with named component schemas. */
export async function buildNamedDocument(
	routes: readonly ApiRoute[] = PUBLISHED_API_ROUTES
): Promise<Json> {
	const named = await loadNamedSchemas();
	const converter = new Converter(named);
	const perRoute = new Map<ApiRoute, RouteSchemas>();
	for (const spec of routes) {
		perRoute.set(spec, {
			body: spec.body ? converter.convert(spec.body, "input") : undefined,
			query: spec.query ? queryParameters(converter, spec.query) : undefined,
			response: spec.response
				? converter.convert(spec.response, "output")
				: undefined,
		});
	}
	const extras = EXTRA_SCHEMAS.map(({ direction, name }) => {
		const schema = named.get(name);
		if (!schema) {
			throw new Error(`@alchemy/shared exports no ${name}${SCHEMA_SUFFIX}`);
		}
		converter.convert(schema, direction);
		return { direction, name };
	});

	const split = converter.splitNames();
	const inputName = (name: string) =>
		split.has(name) ? name + INPUT_SUFFIX : name;
	const schemas = componentSchemas(converter, split, inputName);
	for (const { direction, name } of extras) {
		const target = direction === "input" ? inputName(name) : name;
		if (!(target in schemas)) {
			throw new Error(`Schema ${name} was not emitted`);
		}
	}

	const document = buildOpenApiDocument(routes, {
		serverUrl: "https://api.example.com",
		version: "0.0.0",
	});
	const paths = document.paths as Record<string, Record<string, Json>>;
	for (const [spec, found] of perRoute) {
		const operation = paths[spec.path]?.[spec.method.toLowerCase()];
		if (!operation) {
			throw new Error(`No operation for ${spec.method} ${spec.path}`);
		}
		applySchemas(operation, spec, found, inputName);
	}
	const components = document.components as Json;
	components.schemas = Object.fromEntries(
		Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))
	);
	// The server URL and document version are deployment details, not types.
	document.servers = undefined;
	return document;
}

const HEADER = `/**
 * Generated by \`bun run generate\` from the API contract in
 * \`@alchemy/shared\`. Do not edit by hand.
 */
`;

/** Source text of `src/generated/api.ts`. */
export async function generateApiTypes(): Promise<string> {
	const document = await buildNamedDocument();
	const ast = await openapiTS(
		JSON.parse(JSON.stringify(document)) as Parameters<typeof openapiTS>[0],
		// A field with a default is optional in a request, not required.
		{ alphabetize: true, defaultNonNullable: false }
	);
	return HEADER + astToString(ast);
}

if (import.meta.main) {
	const source = await generateApiTypes();
	writeFileSync(OUTPUT, source);
	console.log(`Wrote ${OUTPUT} (${source.split("\n").length} lines)`);
	// The typed route methods (src/generated/routes.ts) use the types above.
	const routes = writeRoutes();
	console.log(`Wrote ${ROUTES_OUTPUT} (${routes.split("\n").length} lines)`);
}
